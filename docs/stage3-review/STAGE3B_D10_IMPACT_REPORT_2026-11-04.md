# Stage 3B — D10 read-only impact report (Chiuba-dev, 2026-11-04)

*Read-only. Source: SELECT-only exports from Chiuba-dev (`pjvspgmciblnmmulkena`) of `group_obligation_events`, `group_members` and `groups`; analysed offline with the real classifier, resolver and decision functions (`backend/scripts/stage3b_d10_impact_report.ts`). No data was written, no fixture created, no switch enabled. Exemptions: 0 rows exist on Chiuba-dev.*

## The I-16 limitation (read this first)

The Chiuba-dev evidence log holds **10881** events: **10879 baseline** (a status snapshot taken at installation: the obligation's status is known, *when it happened is not*), **2 live** (claim_released, claim_released). **Dated missed events: 0. Dated recovered events: 0.** So for almost every historical record the evidence can say *what the status was at the snapshot* but not *when a miss or recovery occurred*, nor whether a payment was a recovery after a miss. This report therefore **cannot establish that counters and evidence are equivalent** and does not infer missing history. Differences below are *measured disagreements between two incomplete views*, not proof that either is right.

Also: 2845 of 2922 memberships belong to `ZZ_TEST_*` fixture groups. The first table is the realistic population (non-test); the second is shown only because it is where almost all the data is.

### Non-test groups (real-looking population)

Members: 77 (active 77); groups: 25.

**Resolver source and evidence sufficiency (all members)**

| Measure | Members | Share |
|---|---|---|
| source = evidence | 47 | 61.0% |
| source = counters | 30 | 39.0% |
| source = unavailable | 0 | 0.0% |
| evidence meets the 3-decided floor | 0 | 0.0% |
| evidence has obligations but ALL baseline-only (no live-backed event) | 47 | 61.0% |
| evidence has any live-backed obligation | 0 | 0.0% |
| no evidence rows at all | 30 | 39.0% |
| reason: evidence_incomplete (counters hold more misses than the evidence) | 0 | 0.0% |
| reason: evidence corroborated by counters | 47 | 61.0% |
| reason: evidence knows MORE misses than the counters | 0 | 0.0% |
| members with a recovered obligation (kept as an original miss) | 0 | 0.0% |
| members with an exempted miss | 0 | 0.0% |

**Decisions: legacy versus evidence-based (active members)**

| Consumer | Legacy yes | Resolver yes | Resolver unknown | Outcome changes | Direction of change |
|---|---|---|---|---|---|
| removal | 0 | 0 | 0 | 0 | 0 newly adverse / 0 newly cleared |
| promotion | 10 | 10 | 0 | 0 | 0 newly adverse / 0 newly cleared |
| early_payout | 69 | 69 | 0 | 0 | 0 newly adverse / 0 newly cleared |

**Group Behaviour contribution input (lifetime success rate = made / (made + missed))**: 53 active members have any history; the rate changes for 0 (0.0%); mean absolute change among those n/a, largest 0.000.

**Group Health completion rate (group made / (made + missed))**: 13 groups have any history; the rate changes for 0 (0.0%); largest change 0.000. Legacy uses the group-level counters; the evidence figure is the sum of its members' resolver-effective counts (used only if at least one member has usable evidence).

**Ranking (partial)**: 19 groups with 2+ active members; the order by the two counter-fed criteria (consistency, completed history) changes in 0 (0.0%). Group Behaviour score, Trust band and the seeded draw are not part of this export, so the true number of changed payout orders can only be equal or higher.

**D4 denominator (unique obligations vs attempts)**: of 47 members whose source is evidence, 0 have a legacy attempts figure (made + missed) different from the number of unique decided obligations; 0 recovered obligations are counted once (they would count twice as attempts).

### Test-fixture groups (ZZ_TEST_*)

Members: 2845 (active 2035); groups: 1157.

**Resolver source and evidence sufficiency (all members)**

| Measure | Members | Share |
|---|---|---|
| source = evidence | 1230 | 43.2% |
| source = counters | 1615 | 56.8% |
| source = unavailable | 0 | 0.0% |
| evidence meets the 3-decided floor | 356 | 12.5% |
| evidence has obligations but ALL baseline-only (no live-backed event) | 2237 | 78.6% |
| evidence has any live-backed obligation | 0 | 0.0% |
| no evidence rows at all | 608 | 21.4% |
| reason: evidence_incomplete (counters hold more misses than the evidence) | 1 | 0.0% |
| reason: evidence corroborated by counters | 491 | 17.3% |
| reason: evidence knows MORE misses than the counters | 739 | 26.0% |
| members with a recovered obligation (kept as an original miss) | 4 | 0.1% |
| members with an exempted miss | 0 | 0.0% |

**Decisions: legacy versus evidence-based (active members)**

| Consumer | Legacy yes | Resolver yes | Resolver unknown | Outcome changes | Direction of change |
|---|---|---|---|---|---|
| removal | 0 | 50 | 0 | 50 | 50 newly adverse / 0 newly cleared |
| promotion | 107 | 618 | 0 | 511 | 511 newly adverse / 0 newly cleared |
| early_payout | 1994 | 1994 | 0 | 0 | 0 newly adverse / 0 newly cleared |

**Group Behaviour contribution input (lifetime success rate = made / (made + missed))**: 733 active members have any history; the rate changes for 535 (73.0%); mean absolute change among those 1.000, largest 1.000.

**Group Health completion rate (group made / (made + missed))**: 769 groups have any history; the rate changes for 659 (85.7%); largest change 1.000. Legacy uses the group-level counters; the evidence figure is the sum of its members' resolver-effective counts (used only if at least one member has usable evidence).

**Ranking (partial)**: 640 groups with 2+ active members; the order by the two counter-fed criteria (consistency, completed history) changes in 255 (39.8%). Group Behaviour score, Trust band and the seeded draw are not part of this export, so the true number of changed payout orders can only be equal or higher.

**D4 denominator (unique obligations vs attempts)**: of 1230 members whose source is evidence, 760 have a legacy attempts figure (made + missed) different from the number of unique decided obligations; 4 recovered obligations are counted once (they would count twice as attempts).

### All groups

Members: 2922 (active 2112); groups: 1182.

**Resolver source and evidence sufficiency (all members)**

| Measure | Members | Share |
|---|---|---|
| source = evidence | 1277 | 43.7% |
| source = counters | 1645 | 56.3% |
| source = unavailable | 0 | 0.0% |
| evidence meets the 3-decided floor | 356 | 12.2% |
| evidence has obligations but ALL baseline-only (no live-backed event) | 2284 | 78.2% |
| evidence has any live-backed obligation | 0 | 0.0% |
| no evidence rows at all | 638 | 21.8% |
| reason: evidence_incomplete (counters hold more misses than the evidence) | 1 | 0.0% |
| reason: evidence corroborated by counters | 538 | 18.4% |
| reason: evidence knows MORE misses than the counters | 739 | 25.3% |
| members with a recovered obligation (kept as an original miss) | 4 | 0.1% |
| members with an exempted miss | 0 | 0.0% |

**Decisions: legacy versus evidence-based (active members)**

| Consumer | Legacy yes | Resolver yes | Resolver unknown | Outcome changes | Direction of change |
|---|---|---|---|---|---|
| removal | 0 | 50 | 0 | 50 | 50 newly adverse / 0 newly cleared |
| promotion | 117 | 628 | 0 | 511 | 511 newly adverse / 0 newly cleared |
| early_payout | 2063 | 2063 | 0 | 0 | 0 newly adverse / 0 newly cleared |

**Group Behaviour contribution input (lifetime success rate = made / (made + missed))**: 786 active members have any history; the rate changes for 535 (68.1%); mean absolute change among those 1.000, largest 1.000.

**Group Health completion rate (group made / (made + missed))**: 782 groups have any history; the rate changes for 659 (84.3%); largest change 1.000. Legacy uses the group-level counters; the evidence figure is the sum of its members' resolver-effective counts (used only if at least one member has usable evidence).

**Ranking (partial)**: 659 groups with 2+ active members; the order by the two counter-fed criteria (consistency, completed history) changes in 255 (38.7%). Group Behaviour score, Trust band and the seeded draw are not part of this export, so the true number of changed payout orders can only be equal or higher.

**D4 denominator (unique obligations vs attempts)**: of 1277 members whose source is evidence, 760 have a legacy attempts figure (made + missed) different from the number of unique decided obligations; 4 recovered obligations are counted once (they would count twice as attempts).

## What this does and does not show

* **Does show:** which members/groups each switch *would* affect today, and by how much, on the data that exists.
* **Does not show:** correctness of either side, or equivalence. Baseline-only evidence has no dated misses; a member whose counter says "missed 1" and whose snapshot says "missed" is corroboration of *status*, not of *history*.
* **Resolver safeguards visible above:** where counters hold more misses than the evidence, the counters win (nothing is lost); where there is no evidence the result is counters or unavailable, never clean.
* **Unknown stays unknown:** "resolver unknown" in the decisions table = promotion/removal not taken on nothing.

## Findings that need a founder decision before any switch is considered

1. **Agreement on the real-looking population is circular, not corroboration.** All 77 non-test memberships show zero differences, but the baseline snapshot in the log was derived from the same state the counters describe. Agreement between a copy and its source cannot show that either is right. No dated event exists to test them against (I-16).
2. **Undated "missed" snapshots would create new adverse decisions.** On the fixture groups, 739 members have a snapshot that knows more misses than their counters ("evidence knows more"). The resolver (correctly, by its design) uses the evidence in that case, which would make **50 removals** and **511 promotions** newly adverse, and would change the Group Behaviour input for **535** members and the Health rate for **659** groups. Those adverse changes would rest on a status snapshot with no date. The fixtures are test data, so no real member is affected today, but the same shape on real data would be a risk. **Decision needed:** whether an adverse change (new removal, new promotion past a recipient, new block) may rest on baseline-only evidence, or must require at least one live-backed (dated) event. The resolver was not changed to answer this for you.
3. **Only 12% of memberships meet the 3-decided-obligation floor and none has a live-backed event**, so every rate computed from this evidence is flagged unknown by the existing floor rule. Group Behaviour and Health "changes" above are therefore differences in *inputs*, not endorsed scores.
4. **Nothing could be shown equivalent.** Where equivalence cannot be established (all of the above), the limitation is stated, not filled.

## How to reproduce (read-only)
`supabase db query --linked -f <events export>` and `<members export>` (SELECT only, Chiuba-dev), then `npx ts-node --transpile-only backend/scripts/stage3b_d10_impact_report.ts events.json members.json`.

## Re-run after the baseline-only restriction (founder decision, 2026-11-04 third pass)
Rule applied: baseline-only or uncertain evidence cannot independently justify a NEW adverse decision; such a result becomes Unknown and the consumer keeps the legacy outcome. Same Chiuba-dev exports, same method.

| Fixture groups (2,845 members; 2,035 active) | Before | After |
|---|---|---|
| Removal: newly adverse | 50 | **0** (50 are Unknown, legacy stands) |
| Promotion: newly adverse | 511 | **0** (511 Unknown, legacy stands) |
| Early payout: changes | 0 | 0 |
| Group Behaviour input changes | 535 (73%) | 24 of 222 members with history (10.8%) |
| Group Health rate changes | 659 groups | 14 of 125 groups with history (11.2%) |
| Ranking order changes (2 criteria only, lower bound) | 255 of 640 groups | 3 of 640 (0.5%) |
Non-test population: still no differences (and still circular, see finding 1). The remaining score/ranking differences are not new adverse penalties from undated evidence: they are the approved unique-obligation denominator correction (a recovered obligation counted once) and recovered/exempt relief. No dated miss exists on Chiuba-dev (I-16), so **no adverse evidence-based decision can currently qualify there**; every adverse switch would behave exactly as legacy on this data.
