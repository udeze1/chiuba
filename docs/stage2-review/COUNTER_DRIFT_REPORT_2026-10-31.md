# Counter versus authoritative evidence: read-only drift report (register D-S2-08c), 2026-10-31

Read-only query `supabase/proposed/counter_drift_report.sql` run on Chiuba-dev. **No counter was modified or recomputed; nothing was written.** Decision D-S2-08c is deferred to Stage 3; this report is evidence for it, not a correction. Chiuba-dev is mostly test and simulation data.

## Method (and its limits)
- Made contributions and amount: contribution transactions of the member in that group that are `success` AND have their complete 3-entry ledger movement (the ledger decides). A `success` transaction with no ledger entry is counted separately and NOT as evidence.
- Missed: obligation rows with status `missed` or `recovered` (a recovered row was a miss; recovery overwrites the status). This is a lower bound from current row state: the immutable obligation log holds only the baseline plus live events since installation, so older misses cannot be reconstructed from it.
- "Test identity" means a `zz-test` email; "non-test" includes simulation identities and users without an email, so it does NOT mean real customers.

## Result (2,922 member rows compared)
| Finding | Count |
|---|---|
| Made counter BELOW ledger-backed evidence (under-count) | 38 |
| Made counter ABOVE ledger-backed evidence (over-count) | 6 |
| Net contributions difference (evidence minus counter) | +32 |
| Amount counter differs from ledger-backed amount | 44 (net +745,000) |
| Missed counter BELOW traced obligation rows | 739 |
| Missed counter ABOVE traced obligation rows | 1 |
| Members with `success` contributions that have NO ledger entry (not counted) | 10 (10 ghost transactions) |
| Made drift: test / non-test identities | 42 / 2 |
| Missed drift: test / non-test identities | 736 / 4 |
The largest missed drifts are members with 150-200 traced `missed`/`recovered` obligation rows and a counter of 0 (simulation-scale groups, test identities): the missed counter is not maintained for rows that the simulations or tests set directly. The 38 under-counts and 10 ghost transactions match the earlier Stage 1 finding (`docs/stage1-review/LEDGER_AND_COUNTER_FINDINGS.md` C); the 6 over-counts are new in this view (counter higher than ledger-backed evidence) and are not explained by that finding.

## What this means for Stage 3
Counters are not an authoritative record: they disagree with the ledger and with obligation rows in both directions, and ranking/eligibility read them. Decision snapshots record the counter values actually used, so they stay truthful either way. Which side to trust for a given decision, and whether to derive the values from the log/ledger, is the open Stage 3 question (D-S2-08c). Run the report again before and after any future change; it never alters data.


## Status (2026-11-01)
The drift findings above remain documented and unmodified; counters were not recomputed and no historical record or financial data was changed. The cached-counter versus authoritative-evidence difference is a Stage 3 audit item (register D-S2-08c, section E).
