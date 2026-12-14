# Backup recovery-coverage comparison (2026-11-29). Nothing deleted.

Backup root holds exactly three folders: `2026-11-27_pre-OW90`, `2026-11-28_pre-OW94`, `2026-11-28_pre-PILLAR3`. BKP-2026-11-29-01 is staged outside the root.

| | 2026-11-27 pre-OW90 | 2026-11-28 pre-OW94 | 2026-11-28 pre-PILLAR3 | BKP-2026-11-29-01 (staging) |
|---|---|---|---|---|
| Taken (UTC) | 11-27 19:41 | 11-28 08:14 | 11-28 21:23 | 11-29 21:59 |
| State | before OW-90 / Session A | before OW-94 install | before Pillar 3 | after all five Session A migrations |
| Tables / rows | 193 / 351,151 | 195 / about 351,185 | 195 / 351,186 | 195 / 351,187 |
| Functions / triggers / indexes / constraints / policies | 224/139/625/725/363 | 236/142/631/734/365 | 237/142/631/734/365 | 244/147/635/739/365 |
| Migration history rows, latest | 246, 20261128120000 | 248, 20261129100000 | 249, 20261129100000 | 254, 20261201100000 |
| Float counter | -578,079 | -578,579 | -578,579 | -578,579 |
| Liquidity events / ledger / transactions | 1,312 / 19,062 / 16,234 | 1,313 / n.a. / n.a. | 1,313 / 19,063 / 16,235 | 1,313 / 19,063 / 16,235 |
| Storage export (4 buckets, 23 objects) | yes (+ OneDrive copy) | no | no | yes; 23/23 object hashes identical to the 11-27 export |
| Restore tested | yes | yes | yes (twice) | yes, new disposable DB, 18/18 items match live |

## Exactly what would be lost if `2026-11-27_pre-OW90` were deleted
1. **The only recovery point from before 2026-11-28 07:11 UTC on this laptop.** Only that state has float counter -578,079, 1,312 liquidity events, 19,062 ledger entries and 16,234 transactions, i.e. before the single 2026-11-28 withdrawal (+1 transaction, +1 ledger row, +1 event, a 500 naira float change). The OneDrive copy `ChiubaBackups\2026-11-27_pre-OW90` holds the same bundle and Storage export, so the capability survives off-laptop only while that copy is kept and downloaded.
2. **The pre-OW-90 schema** (193 tables, 224 functions): the state before migrations 20261119100000 treasury_event_durability, 20261120110000 audit_failure_writer_restricted and 20261129100000 treasury_outbox_atomicity. Rollback to "before OW-90" would no longer be possible from the remaining backups.
3. The stored restore-test outputs for that backup (documentation only).

## What would NOT be lost
- All Storage objects (identical in the new backup, hash-verified).
- Every database state from 2026-11-28 08:14 onward (OW94, PILLAR3, new).
- The data changes between 11-27 19:41 and 11-28 08:14 are contained in the OW94 backup.

## Observation (recommendation only)
`2026-11-28_pre-OW94` (08:14) and `2026-11-28_pre-PILLAR3` (21:23) are near duplicates (one history row apart, no countable data change). If the founder prefers to keep the 11-27 recovery point, the folder that loses the least is `2026-11-28_pre-OW94`. The founder's earlier instruction (replace 11-27) stands unless changed. Nothing is deleted.

## Conditions before any deletion
New backup encrypted (done), integrity-verified (done), restored to a disposable target (done), compared with the post-Session-A baseline (done, 18/18). A deletion would need explicit founder approval naming the exact folder.

## Addendum 2026-11-30: can `2026-11-28_pre-OW94` be replaced? (comparison with `2026-11-28_pre-PILLAR3`; nothing deleted; `2026-11-27_pre-OW90` is preserved by founder decision)
| | pre-OW94 (BKP-2026-11-28-01) | pre-PILLAR3 (BKP-2026-11-28-02) |
|---|---|---|
| Taken (UTC) | 11-28 08:14 (dump stamp 08:05:33) | 11-28 21:23 (dump stamp 20:55:26) |
| Encrypted dump | 27,045,621 bytes, sha256 starts 4a42421e | 27,046,404 bytes, sha256 starts e27bcaba |
| Tables / functions / triggers / indexes / constraints / policies | 195 / 236 / 142 / 631 / 734 / 365 | 195 / 237 / 142 / 631 / 734 / 365 |
| History rows | 248, latest 20261129100000 | 249, latest 20261129100000 |
| Float counter, liquidity events, ledger, transactions | -578,579 / 1,313 / 19,063 / 16,235 | identical |
| Row counts per table | identical to PILLAR3 in 194 of 195 tables | `evidence_capture_failures` 0 to 1 |
| Table of contents | contains everything below | adds exactly 2 entries: function `record_audit_write_failure(text,text,jsonb)` and its ACL |
| Restore test | schema-only pass; full data restore never done | full data restore twice, plus later comparisons |
**Everything in OW94 is contained in PILLAR3**: PILLAR3 differs by one migration (`20261120110000 audit_failure_writer_restricted`, which adds the one function), and one extra evidence-failure row. No data exists in OW94 that PILLAR3 or the new BKP-2026-11-29-01 lacks (event, ledger and transaction counts are equal; the stores are append-only).
**What would be lost if OW94 were replaced:** only the exact recovery point immediately before the OW-94 option B installation (the state without `record_audit_write_failure`). That state is recoverable from PILLAR3 by dropping that single function and using the migration's own rollback file, so the capability is preserved in practice, not as a ready-made dump. A full-data restore of OW94 was never rehearsed, so it is also the least-proven of the three.
**Conclusion:** OW94 can safely be replaced by BKP-2026-11-29-01 (which is newer, fully restore-tested and compared) with the single caveat above. This is a finding, not an action: no folder has been deleted or moved, and replacement needs a separate explicit founder approval naming the folder. Folder set that would result: `2026-11-27_pre-OW90`, `2026-11-28_pre-PILLAR3`, `2026-11-29_pre-SESSION-B`.
