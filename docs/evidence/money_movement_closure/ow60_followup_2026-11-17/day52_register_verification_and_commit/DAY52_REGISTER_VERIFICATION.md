# Day 52: trigger-register verification against the hosted migration history

Method: read-only query (BEGIN READ ONLY; one SELECT; ROLLBACK) on the linked project pjvspgmciblnmmulkena (Chiuba-dev, the only project visible to the CLI), through the same mechanical guard as Days 46 and 49. Result: q1_migration_history_READONLY_RESULT.json (transaction_read_only = on, database postgres). Only versions and migration names were selected. No write, no migration, no history repair.

| Version | Name | In hosted history | Functions / trigger vs the 2026-11-20 baseline | Status the register shows |
|---|---|---|---|---|
| 20261117110000 | balance_check_multi_posting | YES, same name | assert_balance_matches_ledger: body identical | APPLIED (recorded) |
| 20261117120000 | wallet_transfer_self_guard | YES, same name | process_wallet_transfer: body identical | APPLIED (recorded) |
| 20261117140000 | transaction_status_transitions | YES, same name | guard_transaction_status_transition: body identical; trigger trg_transactions_status_transition present | APPLIED (recorded) |
| 20261117150000 | financial_integrity_findings | YES, same name | financial_integrity_findings and financial_integrity_report: bodies identical, same signature | APPLIED (recorded) |

The identity migrations 20261122090000 and 20261123090000 are NOT in the hosted history (empty result), as expected.

## Correction of a Day 51 statement (original Day 51 evidence is preserved unchanged)
Day 51 wrote that version 20261117150000's function exists in the baseline "with a later signature", and its evidence file register_status_vs_baseline_by_migration.txt classified that row "none ... in the baseline". Both were wrong: my Day 51 comparison keyed on the literal default-value text ('{}' versus '{}'::text[]), so it missed a function that is in fact identical. The Day 52 comparison (object_comparison_migrations_vs_baseline.txt/.json) normalises that and shows identical bodies. The Day 51 conclusion (applied) stands, now proven by the hosted history rather than inferred from objects.

## Register change (docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md)
Only the status cell of the four rows. Each now cites the committed hosted-history evidence above and states precisely what was compared. The six other rows that still say PROPOSED, NOT APPLIED name versions that are absent from the hosted history and whose objects are absent from the baseline: consistent. Section 13 already said "APPLIED to Chiuba-dev; production unverified" for these items.
