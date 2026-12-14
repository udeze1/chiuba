# KYC Stage 2 — migration chronology reconciliation (Part 3) (2026-11-30; read-only)

## The reported discrepancy
Hosted history shows latest `20261201100000`, the calendar date is 2026-11-30, and the proposed identity-event migration is `20261202100000`.

## Evidence (all read-only, taken 2026-11-30 about 13:37 UTC)
| Check | Result |
|---|---|
| 1. System date and time | 2026-11-30 13:37:17 UTC |
| 2. Database server clock | 2026-11-30 13:37:18 UTC (agrees with the system clock to the second) |
| 3. Local migration files | the highest tracked file in both trees is `20261129100000_treasury_outbox_atomicity.sql` (integration) / `20261118120000` is the newest in the main tree's `migrations` folder; none dated after today |
| 4. Hosted history | 255 rows, 255 distinct versions, no duplicates; top versions: `20261201100000` remove_member_atomic, `20261130100000` contribution_paid_requires_transaction, `20261129110000` treasury_event_gaps_coverage, `20261129100000`, `20261128120000` … |
| 5. Any version in the future? | exactly ONE hosted version is later than today's date: `20261201100000` (`remove_member_atomic`). It was applied before this workstream and is not ours |
| 6. Collision or ordering issue | none. `20261118100000` (ours) and `20261118100500` (lock) have no hosted row with the same version; the neighbouring hosted `20261118110000`, `20261118110500`, `20261118120000` are different versions. `20261202100000` is later than every hosted version, so it sorts last and collides with nothing |
| 7. Partial application | none. For each of the three files: no history row, no function (`apply_kyc_decision` absent), no index (`events_identity_once_per_user` absent), `kyc_actions` still 7 columns |
| 8. History repair needed? | no repair of existing history. After each approved installation one history row is recorded for that file (the Session B method: execute the single file, check, then `supabase migration repair --status applied <version>` from an isolated workdir). `db push` is not used |
| 9. Hashes | unchanged: migration 1 `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62`; migration 2 `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc`; lock `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49`; rollbacks `a2d53dfa…2d99`, `b8d2e9f3…171c7`, `aa3a77cf…7169` (full values in the inventory) |

## Interpretation
The "future" dates are not an error in this workstream. The project's migration versions are an ordered sequence allocated ahead of the calendar (the Session B work already allocated versions up to `20261201100000`; Treasury and Pillar work used `202611xx` numbers over a number of days). The version only has to sort correctly and be unique. `20261202100000` sorts after the highest hosted version, so ordering is correct; `20261118100000` sorts before several applied versions, which is the same situation as the already installed `20261118110500` and is safe because the function is self-contained and idempotent (`CREATE OR REPLACE`, additive columns).

## Findings and consequences
1. **No rename is needed or proposed.** No timestamp was changed.
2. **One pre-existing observation, not ours:** the hosted versions `20261129110000`, `20261130100000` and `20261201100000` have no file in either tree's `supabase/migrations` folder (local tracking gap; same family as the standing "migration reproducibility" carry-forward). It does not affect our two files. Recorded; nothing repaired.
3. **Installation sequence stays:** (1) `20261118100000`, (2) `20261202100000`; `20261118100500` (lock) is separate and later.
4. If the founder prefers calendar-true numbering, a rename of `20261202100000` to a version after the next hosted version is a change that would need new hashes; I recommend against it (would change an already reviewed hash for no ordering benefit).
Status: chronology reconciled; no blocker.
