# Chiuba master execution roadmap (2026-11-29)

Planning only: nothing here is approved, installed, merged, committed or deployed. It orders the work behind `CHIUBA_FOUNDER_DECISION_PACKET_2026-11-29.md` (42 decisions), `CHIUBA_ENGINEERING_INTEGRATION_MAP_2026-11-29.md` and `CHIUBA_FINANCIAL_INTEGRITY_AND_MONEY_MOVEMENT_ROADMAP_2026-11-29.md`. The founder holds every product, financial, irreversible, hosted and production decision. Standing rules carried into every phase: no hosted write or material migration without a fresh verified encrypted backup and explicit approval of the exact operation (D-MF-55, D-MF-58); backup custody deferred for development and mandatory before launch (D-MF-61), never a substitute for those approvals; no `db push` (held `20261104110000`, OW-88); no real customer funds or provider payments before the production phase; every pillar CLOSED only on evidence.

## Phase 1: founder decisions
- **Entry:** this packet delivered.
- **Tasks:** you take the decisions, one at a time, in the dependency order of the packet (Tier 0 housekeeping, Tier 1 policy, then the Tier 2 install approvals when their phase is reached). Engineering supplies evidence on request, nothing more.
- **Dependencies:** none.
- **Required approvals:** each decision is its own approval; none implies another.
- **Evidence of completion:** each decision recorded in the Founder Decision Register with its exact scope.
- **Exit:** the Tier 0 and Tier 1 decisions are recorded (enough to start Phase 2); Tier 2 and 3 can follow later.
- **Blockers:** founder availability. Policy-dependent work (Pillar 5 and 6 fixes, FI-039) cannot start before its decision.
- **Rollback:** decisions are revisable by a later recorded decision; nothing is built yet.

## Phase 2: local remediation
- **Entry:** decisions for the item (Tier 1) or a clear defect needing no policy (FI-041, FI-048 already done).
- **Tasks:** implement each approved change in its own worktree with focused regression tests on disposable databases restored from the latest backup: the Pillar 5 rules (slot policy, recovered misses, excuse path and grace handling, removal explanation, documented sequence), FI-038 after caller analysis, FI-039 per decision, FI-040 cycle field if chosen, Pillar 6 links (transaction prefill and reference lookup, dispute issues, refund visibility, duplicate merge), FI-043 template. Migrations are only PREPARED (proposed folder, with down file and hash).
- **Dependencies:** Pillar 6 dispute route after the Pillar 5 slot and excuse decisions; the resolver switch decision before ranking changes.
- **Required approvals:** local commits per worktree (DP-F8); frozen-layer edits need your go-ahead in each case (Group Savings, support, notification templates).
- **Evidence:** red-then-green tests, causal control for each defect, regression baselines unchanged, tsc clean.
- **Exit:** every approved item implemented, tested and committed locally with an exact file list.
- **Blockers:** decisions; frozen-layer approvals.
- **Rollback:** discard the branch; nothing is hosted.

## Phase 3: financial integrity and money movement (internal ledger)
- **Entry:** Phase 2 items for the ledger scope merged locally; the older proposed migrations re-validated against the current hosted schema (DP-E5, read-only).
- **Tasks:** complete the internal-ledger scope of the money-movement roadmap: Treasury remaining items, OW-78 and OW-83 key gaps, internal refund and suspense resolution tests, outcome-history gaps, monitoring wiring design, reconciliation exception procedure, incident procedure. Distinguish and keep out of scope everything that needs the provider.
- **Dependencies:** Phase 2; the refund rule (DP-A3).
- **Required approvals:** none hosted in this phase.
- **Evidence:** disposable restores show invariants hold (counter equals events, difference -15,500 unchanged, ledger and balance equality) under every new path; monitors report clean.
- **Exit:** the internal-ledger items are IMPLEMENTED and tested; provider items are explicitly listed as BLOCKED, PRODUCTION API REQUIRED.
- **Blockers:** none beyond decisions.
- **Rollback:** discard the branch.

## Phase 4: integration and code consolidation
- **Entry:** Phases 2 and 3 committed locally; publication strategy decided (DP-F7).
- **Tasks:** merge in this order onto the release lineage (`c221379` then Pillar 3 `1315b29`): (1) Pillar 4 and Pillar 5 branches (resolve the manifest conflict by keeping every added line); (2) Pillar 6 changes; (3) the main working tree's 8 differing files by a deliberate three-way merge (especially `adminStaff.ts` and `auth.ts`), never by overwriting; secret scan of the history before any push; documented commits with exact file lists; the full bounded regression of the integration map section 10.
- **Dependencies:** Phases 2 and 3; the main tree's founder-owned edits.
- **Required approvals:** merge and push approvals (nothing pushed until you decide); each frozen-layer touch.
- **Evidence:** one coherent branch that type-checks and passes the regression set; a list of every commit; the secret-scan result.
- **Exit:** one integrated candidate, still local or pushed only on your decision.
- **Blockers:** the unresolved diffs in the main tree; the 98-commit publication question.
- **Rollback:** the original branches and the main working tree remain untouched; integration happens on a new branch.

## Phase 5: Chiuba-dev installation (development, never production)
- **Entry:** the integrated candidate; your approval per file; a fresh verified encrypted backup each session.
- **Tasks and order:** (1) a migration manifest with hashes (integration map section 4); (2) per session: backup, hash recheck, before-snapshot; (3) Treasury T1, T2, T3, one file at a time, apply-then-repair, drift check exit 0 after each; (4) the contribution guard; (5) the atomic removal function (verify the function is callable); (6) re-validated older hardening only if still wanted; (7) the 36-payout operation once, uninterrupted, then the after-snapshot; the 18 and 2 closures only by separate decision; (8) deploy the integrated backend to the chosen runtime against Chiuba-dev (needs DP-F4); (9) Treasury T4 with a rolled-back probe only after the release; (10) verification queries: counter, derived total, difference, ledger, transactions, outcomes, handled per checklist.
- **Dependencies:** the runtime decision for steps 8 and 9; backups for every session.
- **Required approvals:** each exact file and operation; the runtime; the release.
- **Evidence:** before and after snapshots and catalog checks per step, recorded in a hosted-installation report.
- **Exit:** every approved item INSTALLED and verified on Chiuba-dev, with the reconciliation figures unchanged except where a step is meant to change them.
- **Blockers:** custody is NOT a blocker for development (D-MF-61) but no hosted financial write happens without the backup rule; the hosted CLI path for the 36 file is unexercised (an interruption must be resolved by waiting and read-only inspection, never assumed).
- **Rollback or recovery:** each migration has a down file (rollback does not undo rows written after install); the 36 statuses are terminal; only a whole-project restore recovers data and it has never been rehearsed on hosted. Stop on any unexpected state and report; no repair.

## Phase 6: device and operational verification
- **Entry:** a deployed, monitored build on Chiuba-dev and a physical device with a test account and test funds.
- **Tasks:** walk the customer journeys end to end (contribution receipt: success, processing, failure, retry; held and delayed payout; default, removal and explanation; ticket with transaction link; refund visibility; notifications); run the seven support scenarios with the founder-operated routine (DP-D4); observe the scheduled jobs and monitors for an agreed period; rehearse an incident and a reconciliation exception.
- **Dependencies:** Phase 5 and the runtime.
- **Required approvals:** none hosted beyond Phase 5; test funds only.
- **Evidence:** recorded screens, references and ledger rows per state; monitor reports; the daily support routine log.
- **Exit:** each pillar's customer-visible and operational evidence recorded.
- **Blockers:** device availability; any defect found returns to Phase 2.
- **Rollback:** a defect found here is fixed locally and re-verified; no production exposure exists.

## Phase 7: production readiness
- **Entry:** Phase 6 exit; provider track results.
- **Tasks:** hosted backups and point-in-time recovery enabled and a restore tested into a separate project; independent backup custody (an independent encrypted copy tested from another device with the independently held passphrase, a second custodian, a rehearsed recovery); a production project inspected read-only (OW-52); the real provider evidence (VFD written answers, webhook through a tunnel, retries, timeouts, reversals, bills, virtual accounts, statements, commercial terms); security review (key rotation, webhook signature enforcement, CORS, session revocation, error masking); monitoring and alerting to a person; incident, reconciliation-exception and support procedures; legal and compliance items outside engineering (SCUML, retention); a minimal-funds real-money rehearsal.
- **Dependencies:** all earlier phases; the provider's answers; infrastructure and cost decisions.
- **Required approvals:** the production project, the provider go-live, every hosted production action, the launch decision itself.
- **Evidence:** the six-pillar evidence below plus independent recovery evidence.
- **Exit:** the launch decision, taken only by you.
- **Blockers:** BLOCKED, PRODUCTION API REQUIRED items; custody; hosted backups; the runtime.
- **Rollback or recovery:** a tested restore from the independent copy and from hosted backups; a documented stop procedure for real money.

## Backup and recovery: the distinctions that must stay visible
Local encrypted backup integrity (done: hash, decryption, listing); successful local restore (done: repeated, figures match); independent backup custody (NOT done: three older encrypted copies are in the founder's OneDrive under the earlier approval, but the newest is not, the passphrase is held on one laptop and no round-trip decryption test exists); hosted backup availability (absent); point-in-time recovery (absent); independently tested production recovery (absent). No backup was uploaded and no passphrase or plaintext dump was moved or deleted in this planning exercise.

## Evidence still required per pillar before it can be CLOSED
| Pillar | Evidence still required |
|---|---|
| 1 Accurate balances | Treasury and hardening installed and verified on Chiuba-dev with unchanged figures; reconciliation and monitor running on a runtime for an agreed period and reporting clean; display-versus-ledger check; provider statement comparison (needs the provider) |
| 2 Reliable payment verification | Real webhook receipt, retry and timeout behaviour, real inbound and outbound payment, reversal, bills (all need the provider or production API); production-mode proof that mock funding is impossible |
| 3 Correct contribution records | Guard installed and verified; FI-038 and FI-039 decided and tested; receipt verified on a device (success, processing, failure, retry); a backend that writes contributions deployed and observed |
| 4 Clear payout management | 36-payout operation executed and verified (or declined by decision); 18 and 2 decided; FI-041 deployed; held-payout wording and customer state verified on a device; pending payouts have an owner on a running scheduler |
| 5 Proper default handling | The five policy decisions implemented and tested end to end; FI-045 to FI-051 closed or accepted; removal, excuse and reinstatement paths verified on a device and in the audit trail; observation of the resolver on real data |
| 6 Support and disputes | Transaction and group linking, dispute route, refund visibility delivered and verified; a founder-operated routine rehearsed; SLA and notices running on the runtime; the seven scenarios walked on a device |

## Honest position
Chiuba is not launch-ready and no pillar is CLOSED. Roughly: what can proceed now is decisions and local work; what needs your hosted approval is the installation set; what needs the provider or production is real payment verification and hosted recovery; what must be complete before launch is the full Phase 7 list.
