# CHiUBA: Fraud and AML Phase 3 Consolidated Review

3 December 2026. Preserve, verify, investigate, redesign and plan. **No implementation; no compliance, launch or production-readiness claim.** Statuses: VERIFIED, NOT VERIFIED, DESIGN COMPLETE, DESIGN GAP, FOUNDER DECISION REQUIRED, EXTERNAL DEPENDENCY REQUIRED, BLOCKED, DEFERRED.

## 1. Deliverables
Authentication and device design; group authorisation design; evidence and case protection design; restriction and release design; operational alerting design; control architecture version 2; implementation roadmap; founder decision schedule; counsel and VFD questions; this review; register entry for three recovered instructions.

## 2. Stage 1: preservation

| Item | Result |
|---|---|
| Delta 6 (11,296,505 bytes) and delta 7 (127,265 bytes) | **VERIFIED**: encrypted hash matches; decrypt-to-hash equals recorded plain hash; folder manifests pass (34 and 4 entries); package file lists equal the folders (35 and 5 files); no passphrase or secret-named file inside; backup register records both correctly |
| Documents represented | All fraud and AML documents and the founder register as of delta 7; the backup register's closing delta 7 paragraph was written afterwards |
| New documents of this programme | preserved in delta 8, recorded in the backup register |
| Off-device copy, custody, restore | **NOT PERFORMED. BLOCKED: founder action** |

### 2.1 Off-device procedure (for you; nothing uploaded)
1. Choose **destination 1** and **destination 2**, independent of this laptop and of each other. (A personal OneDrive folder was used for earlier database backups; using it again needs your approval. I have not chosen a second place.)
2. Copy each `.tar.gpg` and its `.sha256` from `C:\Users\DELL\chiuba-backups-staging\2026-12-03_fraud-aml-phase3\` (delta 6, 7, 8) and, still outstanding, the 2 December packages (v3, delta 4, delta 5).
3. Put the passphrase in a password manager you name, plus a sealed copy held by a custodian you name. Never beside the packages.
4. From destination copies, on a different machine if possible: `sha256sum -c`, then decrypt to a hash only and compare with the plain-stream hash in the backup register; then one real extraction into an empty folder and manifest check.
5. Record date, places in words, custodian and results in the backup register.
No existing copy is deleted or overwritten.

## 3. Stage 2: technical baseline

| Area | Code-confirmed | Test-confirmed (today, isolated) | Mocked or simulated | Unverified |
|---|---|---|---|---|
| PINs and enrolment | yes | PIN routes, flow, protection | device guards | full chain, devices |
| Recovery | yes | admin recovery review | identity checks | operator practice |
| Device binding and cap | yes | replacement biometrics, transfer restriction | database in memory | live triggers today; devices |
| Payment authorisation | yes | policy test | | |
| Group actions | yes (read) | not run | | per-route outcomes |
| AML cases and rules | yes (read; Phase 1 development data) | none exist for core logic | sanctions provider | hosted state since Phase 1 |
| Providers | | | VFD, sanctions, liveness, SMS | all live behaviour |
| Law | texts read, see obligations register | | | applicability |

Run today: 7 files, 125 of 125 passed; worktree status unchanged. No hosted query, provider call or new test file.

## 4. Stages 3 to 5: findings

- **FG-34 VERIFIED** (static plus isolated route test). For accounts with `pin_set` true and no server PIN, a phone code on another phone appears sufficient to reach payments. Accounts onboarded by the current backend do not qualify. Population and full chain **NOT VERIFIED**. No production exists.
- **FG-33 VERIFIED** as narrowed: only contribution, Emergency Fund repayment and mock deposit move money from never-bound accounts. Removing the pass-through alone is not sufficient.
- **FG-35 VERIFIED** (guard absence). Highest consequence: activation, leader departure from a running group, leadership transfer, migration confirmation. Corrections: early-payout request changes nothing; business rules apply on create, join, activate and transfer.
- **New dependency:** FG-01's "watch" hold currently, and unintentionally, brakes takeover withdrawals; close FG-34 first.
- **Correction to the previous review:** the job-failure alert's "reached anyone" means an event was recorded, not that a message arrived.

Details: authentication and device design; group design.

## 5. Stage 6: founder decisions
Three instructions recovered and recorded with exact wording (7 November 16:37 and 21:02, 9 November 11:20 UTC). Open: first activation, cumulative cap, Emergency Fund repayments, meaning of trusted device. Table: decision schedule section 1.

## 6. Stages 7 to 9: designs
Evidence: append-only case events, atomic transitions, frozen original fields, controlled reads (**DESIGN COMPLETE**). Restrictions: one record, six classes, no auto-release, capped renewals, safe cancel, outages refuse rather than queue (**DESIGN COMPLETE**; sanctions coverage **DESIGN GAP**). Operations: durable queue with acknowledgement (**DESIGN COMPLETE**; cover **DESIGN GAP**).

## 7. Stage 10: regulatory and provider reassessment

| Topic | Source-confirmed | Chiuba position | Status |
|---|---|---|---|
| Sanctions: screen before any transaction; freeze and report within 24h; no warning; release only by authority | TFS Regulations regs 12, 13, 19, 23 | duties worded for all persons; no live list or procedure; freeze coverage across all movements unproven; register-failure contingency designed with limits | BLOCKED; EXTERNAL DEPENDENCY REQUIRED |
| Instant payments (first-day in and out limits, opt-out, own limits, inflow and outflow monitoring, one device, liveness) | PSP/DIR/PUB/CIR/001/001 | gaps FG-26, 27, 33; internal transfers capped on replacement; contributions available by your instruction; payouts unchanged | EXTERNAL DEPENDENCY REQUIRED |
| BVN temporary watch-list | PSP/DIR/PUB/CIR/001/002 | screening, monitoring, reporting, retention owner **unallocated**; assume VFD covers nothing | EXTERNAL DEPENDENCY REQUIRED |
| Large transactions | MLPPA s.11(1) | owner unallocated; applicability open | EXTERNAL DEPENDENCY REQUIRED |
| Localisation | circular PSS/DIR/PUB/CIR/001/004; FAQ only press-reported | data: payment records and, if the report holds, backups, replicas, DR, archives, logs, telemetry, fraud data. Chiuba's own: its database, auth, storage, backups, logs, vendors, support access. Passed down from VFD: unknown. No Nigerian host chosen | EXTERNAL DEPENDENCY REQUIRED |

## 8. Operational responsibilities one founder cannot safely carry
Sanctions freeze and report; suspicion reporting; breach notification; out-of-hours fraud response; independent review and maker-checker where required; two-person recovery; any legal clock during absence. Arrangement needed: a second authorised person, or written VFD or contracted cover, plus outside heartbeat monitoring. Outsourcing does not move legal responsibility.

## 9. Coverage
FG-01 to FG-35 each have a mapped control with all twelve fields (architecture section 5). **None is resolved.** BLOCKED: FG-14, 18, 28, 32. EXTERNAL DEPENDENCY: FG-10, 12, 17, 26, 27, 29, 30. NOT VERIFIED cause: FG-24. DEFERRED (recommended): FG-20. DESIGN GAP remains in FG-11 (cover), FG-15 and FG-22 (independence).

## 10. Is Phase 3 ready for controlled implementation planning?

**Yes, for a limited set; no for the rest.**

| Packages | Ready to plan? | Why |
|---|---|---|
| WP1 FG-34, WP2 FG-33, WP4 evidence | **Ready** once Set 1 and FAD-02 are decided and release-line authority exists | internal, verified, testable |
| WP3 group authorisation, WP5 utility holds | Ready after their decisions and frozen-area analysis | internal; policy choices open |
| WP6 restrictions, WP7 operations, WP8 intake | Planning only after Sets 2 and 3; operation needs cover | |
| WP9 monitoring, B1 to B6, readiness gate | **Not ready** | counsel, VFD, providers, cover, hosting |

Ready to plan is not ready to implement, launch or hold real money.

## 11. Limitations
Static reading of one baseline; app behaviour only partly traced; group routes not executed; freeze coverage per movement not proven; legal texts as limited in the obligations register; no device, provider, hosted or restore test; session record is a local file and its quotes should be treated as the evidence, not a signed document.
