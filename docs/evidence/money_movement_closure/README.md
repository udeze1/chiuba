# Money Movement & Financial Integrity: closure evidence pack (updated 2026-11-12)

**Phase status: OPEN (internal gaps remain). See `final_closure_assessment.md`.**
Isolated suite: 3,162 tests passed, 0 failed on the current code (the 7 heavy files previously "carried forward" were executed). Live suite: 66 of 86 files fresh (561 tests passed); 20 files have no fresh passing result (12 not executable under the memory limit, 4 notification/event tests failed in sequence, 1 business-metrics test disagreeing with a verified-correct SQL metric, 2 environmental, 1 skipped by design). Command Center: not browser-tested (no automation tool, no staff login).

## Evidence levels (never merged)
1. Implemented · 2. Type-checked (`npx tsc --noEmit -p .`) · 3. Isolated-tested · 4. Disposable-PostgreSQL-tested · 5. Chiuba-dev applied and verified (read-only here) · 6. VFD-sandbox-tested (historical 18/18) · 7. Production-tested: none · 8. Device-tested: none · 9. Browser-tested: none.

## Contents
| File | Purpose |
|---|---|
| `final_closure_assessment.md` | Decision (OPEN), what is established, internal gaps, external dependencies, risks, what would close it |
| `test_execution_status.md` | Exact test accounting: method, freshness rule, the 20 live files without a fresh pass and why, reassessment of every earlier "stale/unexplained/environmental" item |
| `withdrawals_16_disposition.md` / `withdrawals_16_disposition_2026-11-11.csv` | The 16 withdrawals (₦104,000): confirmed internal test debits, record by record; why "no attempt record" was ambiguous and the fail-closed fix |
| `integrity_measures_disposition.md` | The 13 integrity measures traced to rows (with the closure-pass addendum) |
| `historical_findings_disposition.md` | The 34 open reconciliation findings, OW-22, and the other historical items |
| `contamination_inventory_2026-11-11.csv` / `_summary_...json` | 6,415 records behind the 13 measures, classified; no cleanup executed |
| `open_items_reconciliation.md` | All outstanding work items and their status |
| `chiuba_dev_verification_2026-11-11_final.json` | Fresh read-only verification of Chiuba-dev (migrations, guards, triggers, indexes, permissions, counts, integrity verdict, open findings) |
| `chiuba_dev_verification_2026-11-11.json` | The earlier morning read (kept) |
| `command_center_controls_dev_2026-11-11.json` | The 14 Command Center controls run against Chiuba-dev by script (NOT a browser test) |
| `isolated_final_per_file_coverage.tsv`, `live_final_per_file_coverage.tsv` | Per-file tables from the earlier full passes (superseded for freshness by `test_execution_status.md`) |
| `../vfd_sandbox/` | Historical VFD DEV sandbox evidence (18/18, retained) |
