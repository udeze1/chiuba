# Work item: fixture contamination and the `ZZ_TEST%` name filter — 2026-11-12

Status: **Open, separate data-quality item. The new-users metric was NOT changed by this closure operation.**

## Current definition
`new_users` (ops_growth) = profiles created in the period whose `full_name` is not `ILIKE 'ZZ_TEST%'`. Documented as "Profiles created in the period" with source `profiles.created_at`.

## What the data shows (local rehearsal database, read-only, 2026-11-12)
Of 17,357 profiles, 17,135 match `ZZ_TEST%`. The remaining 222 are counted as "real", but they include names that look like fixtures:
| Name pattern | Count | Note |
|---|---|---|
| `EFD Batch Fixture …` | 39+ (several suffixes) | created by the Emergency Fund test batches |
| `<NULL>` full_name | 39 | origin not established |
| `DEV · E2E Member 1-5` / `DEV · <name> n` | dozens | Developer-edition end-to-end data |
| `MOCK VERIFIED USER` | 14 | |
| `Emeka Okafor` | 9 | |

**No row was reclassified.** These are fixture-looking, not proven test users; unnamed profiles in particular are not evidence of anything. The point is only that the filter cannot tell.

## Why name-based exclusion fails
- It depends on every creator of test data using the `ZZ_TEST` prefix; newer fixtures do not.
- A real customer whose name happened to begin `ZZ_TEST` would be hidden.
- Nothing records "this is test data" on the row.

## Impact
On this local database, "new users" counts fixtures as customers. On hosted Chiuba-dev the same applies wherever its fixtures use other names. Production should hold no fixtures, so the effect is confined to non-production reporting, but it makes any non-production number unreliable as a check on the metric.

## What a decision needs (not done)
Either (a) an explicit marker on the profile (for example a `is_test_account` flag set only by the test-user creation path, with the metric excluding it), or (b) accept a documented list of name prefixes. Option (a) is a schema change and falls under the tracked-migration protocol. Founder/product decision required; recorded here, not implemented.
