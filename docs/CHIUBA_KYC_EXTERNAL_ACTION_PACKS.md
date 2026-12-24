# CHIUBA KYC — external action packs (2026-12-01)
Everything here is **prepared, not sent, not executed**. No message was sent to VFD, counsel or anyone; no restore was run; no key or credential exists or was created. Each pack names its owner, dependency and next action.

## 1. VFD pack (ready to send through your channel — NOT SENT)
Subject: Chiuba onboarding verification — specification and access questions. Please answer in writing.
1. **Liveness / image match:** one call or two? Request format (single image, frames, video; size limits)? Response fields?
2. **Score scales:** the range and direction of the liveness score and of the image-match score; whether a provider pass/fail flag is returned and how it relates to the scores.
3. **Thresholds:** your recommended acceptance values for each score, and the expected false-accept / false-reject rates at those values.
4. **Marginal and inconclusive results:** is there a third state? What do you advise we ask the customer to do?
5. **Retries:** per-customer and per-account limits, rate limits, lock-out behaviour, and whether a retried verification is billed.
6. **Failure behaviour:** timeouts, error codes, outage behaviour, whether a repeated request with the same reference is idempotent, and callback/webhook field names for asynchronous results.
7. **BVN and NIN:** is NIN-only verification permitted and sufficient? Fields returned (name, date of birth, photo)?
8. **Access:** a stable sandbox, the production API access process and date (we understand you test against production).
9. **Cost:** price per verification attempt and per retry, beyond the ₦230 onboarding package we understand applies per customer.
10. **Data handling:** what you retain about a presented BVN/NIN/selfie, for how long, where it is processed, sub-processors; your data-processing agreement, security terms and breach-notification duty.
11. **Sanctions:** do you provide screening? If not, whom do you recommend; fields required (name, date of birth), match semantics, false-positive handling.
12. **Failed verification escalation:** how should we report a failed or disputed verification to you (channel, content, expected response time)?
Owner: founder. Dependency: none. Next action: send, record date and reply. Founder approval: sending is yours. Blocks: Stage 3 Batch 7, Stage 4 KYC-03, Stage 5B, launch.

## 2. Backup, October decrypt and restore-test plan (for authorisation; NOT RUN)
Status kept: BKP-07, -08, -09, -10 INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED.
| Step | Detail |
|---|---|
| Source | newest `BKP-2026-12-01-10`: folder `chiuba-backups-staging\2026-12-01_pre-S4b\` (`.dump.gpg`, `.dump.gpg.sha256`, `.dump.sha256`); earlier restores of BKP-06 into scratch succeeded (the only restore evidence) |
| Integrity first | recompute the encrypted checksum; decrypt through a pipe and compare the stream checksum; count the table-of-contents entries (2,900 for BKP-10). Already done at creation; repeat immediately before use |
| October files | the encrypted October dumps and storage archive are decrypted **only by you**: follow `CHIUBA_KYC_STAGE3_OWNER_DECRYPT_TEST_RUNBOOK.md` (expected plaintext checksum is in it); tell me pass/fail and the checksum; I never read the passphrase |
| Two copies off the laptop | you place two copies of the newest encrypted dump (plus `.sha256`) on two separate devices that are not this laptop and tell me the checksums seen there; I will compare them with the originals |
| Restore destination | a **new, empty, disposable** local PostgreSQL database (`restore_test_<date>`) in the existing local server; never the Chiuba-dev project, never production |
| Procedure | pipe the decrypted stream straight into `pg_restore` (no plaintext file on disk, per the backup rule); compare restored row counts for the main tables with the counts recorded at backup time; run the catalog checks (functions, triggers, privileges) |
| Protection of originals | read-only use of the `.gpg` files; no move, rename or deletion |
| Cleanup | the restore database is **kept until you approve its removal** (standing rule: deletions need your explicit approval); I stop local postgres afterwards |
| Evidence | outcome file with checksums, counts and any difference; only after a pass may the status become RESTORE-VERIFIED (for that backup only) |
Ready to run on one word from you ("authorise restore test of BKP-10"). Owner: founder (October test, off-laptop copies, custodians), me (restore). Blocks: Stage 3 closure and launch (hosted backups/PITR remain a Stage 1 launch blocker, unchanged).

## 3. Counsel brief — review for sending
`CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md` was reviewed against the outstanding issues: **11 questions plus the addendum (questions 12-14)**.
| Issue | Covered by |
|---|---|
| Retention of KYC/identity records | Q1, Q3 |
| Erasure vs claim protection, closed accounts | Q2, Q3, addendum two deletion paths |
| Protected identity records, immutability of claims | Q2, Q12 |
| Legal holds and who approves requests | Q11 (and the erasure two-person rule) |
| Sanctions / STR retention, tipping-off | Q4 |
| Documents, files, attachments | Q5 |
| Audit retention | Q6; Q14 for access logs |
| Consent and biometrics | Q7 |
| Backups | Q8 |
| Keyed fingerprint as personal data | Q9 |
| Regulators, breach timelines | Q10 |
| Cross-border hosting | Q13 |
**Gaps found (add three questions before sending):** (a) the Stage 4 **identity-correction** process (single-person interim) and the lawful basis for keeping before/after values; (b) the **inbound-credit exception** (holding a customer's money restricted until verification, and what Chiuba may or must do if a customer never verifies: return, hold, report; time limits); (c) **liveness/image-match attempt evidence** (retaining attempt scores and a record of failed attempts; retention period). I did not edit the brief; these are listed so you can approve the additions. Not sent; no legal conclusion is claimed or implied. Owner: founder. Blocks: Batch 6, claim triggers, D-S3-08, launch.

## 4. Role and separation-of-duties matrix (no person named or appointed)
| Action | Two-person control today? | Single-person today? | Needed |
|---|---|---|---|
| Erasure request / approval | **yes** (route and database: different people, reason, 7-day window) | no | a named second approver (founder is the only holder of `approve_erasure`/`manage_legal_holds`) |
| Legal-hold release | **yes** (placer cannot release) | no | second holder |
| Tier 2 / Tier 3 approval | disabled | n/a | evidence rules, approver role, database check requester differs from approver |
| Tier 1 administrator approval | no | **yes**, evidence-gated, reason required, intent-first audit | optional second review for approvals outside the automatic path |
| Identity correction (D-K4) | no | **yes**, interim: reason, evidence reference, history, no self-correction | second approver; proposed enhanced control: daily per-administrator count with an alert and a weekly list for the founder (not built) |
| Sanctions-hold release | refused for ordinary approval | no release path exists | a two-person release function and an investigator role |
| Identity-conflict resolution / claim release | staff review | **yes** | counsel Q2 first, then two-person |
| Sensitive document access | no | **yes**, reason + audit-before-release | optional second reviewer for bulk access |
| Role assignment, wildcard retirement | founder only | yes | holders named; seven-step plan prepared |
| Key custody / rotation | not applicable (no key) | n/a | three custodians, two needed to recover |
| Audit-table or fallback administration | database owner only | yes (owner) | access review |
**Roles needed:** `independent_reviewer` (approve permissions only, cannot hold the matching request permission), `identity_investigator` (sanctions/claim review), `compliance_owner`. **Permissions that must be separated:** request vs approve for erasure, correction, Tier 2/3, hold release; document access vs document-policy change; role assignment vs any operational role. **Audit evidence required:** both actor ids and timestamps in append-only rows (built for erasure; to build for correction, Tier 2/3, hold release), intent-first Tier A rows (built), a monthly access review record. Owner: founder (appointments), me (controls after appointment). Blocks: Stage 4 four-eyes claim, Tier 2/3, Batch 2 wildcard retirement, launch.

## 5. Production host and key custody requirements (nothing created)
- **Hosting:** production on a host chosen by you, in a region decided with counsel (Q13); database project separate from Chiuba-dev; point-in-time recovery and hosted backups enabled (Stage 1 launch blocker, unchanged); secrets only in the host's secret store.
- **Secret store:** managed secret service; access limited to the running service identity plus break-glass; no secrets in the repository, chat or this laptop; read audit enabled.
- **Key generation:** the identity-hash pepper (32 random bytes) generated inside the secret store; a key check value (KCV) recorded; never displayed.
- **Three custody copies:** three sealed copies on three media in three places, three named custodians, written recovery needing two of three (design to confirm); recovery rehearsed once with a **test** key.
- **Rotation:** new version N+1 added to the key ring; old versions kept for as long as any claim uses them; legacy version 1 never removed; rotation owner and cadence set by you.
- **Activation and cut-over:** counsel Q9 answered; rehearsal on Chiuba-dev with a test key; set `IDENTITY_HASH_ACTIVE_VERSION`, `IDENTITY_HASH_PEPPER_V<N>`, optional KCV, `IDENTITY_HASH_REQUIRE_KEYED=true`; restart; three smoke checks; rollback = unset the active version (keyed rows then refuse, never downgrade).
- **Recovery:** loss of every key copy makes keyed fingerprints unmatchable (not the legacy ones); hence the three copies and the drill.
- **Access control:** deploy identity and key readers separated; no human reads the key.
- **Production boot checks:** wire `assertIdentityHashingReadyForProduction` (written, not wired) and the existing refusals (mock providers, webhook signature, missing secrets) into one production boot test (engineering task; needs your go).
Owner: founder. Blocks: Batch 5 activation, launch.

## 6. D-S3 items
D-S3-04, -08, -10, -12 remain AWAITING FOUNDER with the dependencies in `CHIUBA_KYC_DEPENDENCIES_AND_NEXT_STAGE.md` section 3.

## 7. Audit-alert routing requirements (NOT LIVE; not claimed)
**Exists today:** essential scheduled-job failures page every active administrator through the notification platform (`alertOpsAdmins`, throttled once per six hours per job); `audit_fallback_replay` was added to that list this round (code and test; not verified in a real environment). Audit and KYC alerts are otherwise **log lines only** (`[AUDIT][ALERT]`, `[KYC_DECISION][ALERT]`).
| Event | Alert needed | Recipient | Escalation | Failed delivery |
|---|---|---|---|---|
| Audit write refused (503 `AUDIT_UNAVAILABLE`) on a protected action | yes, throttled | on-call administrator and founder | page repeats if still failing after the throttle window | log, keep retrying, counter on the dashboard |
| Audit-fallback rows unreplayed beyond a founder-set age | yes | same | escalate to founder | same |
| `audit_fallback_replay` job failing | **built (pages)** | all active administrators | existing throttle | existing rule: a page that reached nobody is retried at the next failure |
| KYC decision failure (`apply_kyc_decision` error or missing) | yes | KYC reviewer, founder | same | same |
| Live liveness policy unset (503) | yes | founder | immediate | same |
| Identity hashing misconfigured (503) | yes | founder | immediate | same |
| Sanctions hold created; identity conflict opened | queue notice | investigator | unreviewed beyond a founder-set age | same |
| Inbound credit flagged as restricted | daily summary | operations | unresolved beyond a founder-set age | same |
| Break-glass wildcard use | yes | founder | immediate | same |
**Not decided by me:** the ages and throttle windows (founder), and the real delivery channel beyond in-app/push (email, SMS, chat) and who is on call. **Monitoring and acknowledgement:** each alert needs an acknowledged-by record; none exists yet. **Audit evidence:** alert sent/failed/acknowledged rows (to build). Do not describe alert routing as live until a test alert reaches a named person in the production-like environment. Owner: founder (recipients, thresholds, channel), me (build and test). Blocks: launch (launch register item 7).

## 8. Prioritised founder action list
1. Confirm or amend the six decisions (proposal file) — unblocks Stage 4 policy basis. 2. Confirm the D-K5 inbound-credit wording as built (restricted-by-derivation, no ledger change). 3. Approve (or decline) seeding rules 0014-0016. 4. Send the VFD pack. 5. Authorise the restore test; do the October decrypt; place two copies off the laptop. 6. Approve the three extra counsel questions and send the brief. 7. Name role holders and a second reviewer. 8. Choose production host and secret store; name three key custodians. 9. Decide audit-alert recipients, thresholds and channel. 10. Device-test the profile screen, the onboarding order and the held-balance message. 11. Decide D-S3-04/08/10/12.



## Closure reconciliation (2026-12-01) — classification
**Authority:** the section "KYC STAGES 3 AND 4 — IMPLEMENTATION CLOSURE AND DEFERRED-DEPENDENCIES RECORD" in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This document holds evidence only and carries no competing decision record.
Status convention: **IC** implementation closed; **OV** operational validation outstanding; **ED** deferred, external provider or production dependency; **PR** production readiness (not claimed).
- **Stage 3:** IC for the internal scope; Batches 3 and 4 remain CLOSED. Outstanding: OV (October decrypt, two off-laptop copies, custodians, BKP-10 restore test, audit-alert delivery); ED (production host, secret store, key custody, counsel answers, VFD items X-VFD-01 to 06); D-S3-04/08/10/12 AWAITING FOUNDER (D-S3-10 and D-S3-12 are launch gates). BKP-07 to BKP-11 remain INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED.
- **Stage 4:** IC for the internal scope; KYC-12 CLOSED for sequencing only. Outstanding: OV (device test not performed; independent reviewer not appointed; enhanced correction controls not built; four-eyes not claimed); ED (VFD thresholds and retry numbers, X-VFD-01/02). D-K8 and D-K9 principles unchanged.
- **Not claimed:** production readiness, restore, alert delivery, legal approval, provider integration, device verification.
- **Blocks programme progression:** none of the above. Hosted history re-verified at 266 (latest `20261203170000`).



## Addendum (2026-12-01, B1 round 2): new questions, NOT SENT
Counsel questions 25-29 and VFD questions V13-V16 are written out in `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md` section 9.4. Counsel brief: 29 questions. VFD pack: 16 questions. In short: whether the 12 March 2026 CBN circulars bind Chiuba or only its partner bank (25); what the liveliness requirement demands and whether it requires matching to the BVN/NIN photograph, which no source read says (26); whether Chiuba's consent satisfies BVN framework s.1.7 (27); whether the 1 January 2027 data-localisation circular reaches identity and biometric data and the backend hosting (28); who performs NIBSS ICAD profiling within 24 hours (29); VFD's licence and consent model for BVN/NIN access (V13); which 2026 requirements VFD's service satisfies and what evidence it shares (V14); ICAD profiling responsibility (V15); server and sub-processor locations (V16). Delivery status unchanged: nothing has been sent to counsel or VFD.
