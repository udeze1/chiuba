# Staging project proposal (revised 2026-10-27). NOT CREATED; no plan changed; no charge incurred

Purpose: a disposable, isolated Supabase project in which the checks that cannot be proven on Chiuba-dev can be proven: runtimes of the 11 reconciliation checks at production-shaped volume, an unattended 02:00 to 04:15 WAT scheduler window, and a critical alert reaching a real admin device. It is also the first place to apply the proposed migrations (ledger-integrity guards, reconciliation subject key, Emergency Fund debt integrity) and the clean baseline that cannot be had in place (the ledger is immutable).

Labels: **[verified]** established this phase; **[inference]**; **[not verified]** needs a person or a source I cannot reach.

## 1. The organisation's actual plan: NOT VERIFIABLE from here; the evidence conflicts

What I did: asked the CLI (`supabase orgs list`): it returns only the organisation's name ("Papilo.JR Org", id `qrmtiotyjscbiebovlxc`) and no plan. The plan is available through the management API, which needs the CLI's stored login token; I did not extract that credential. 

What the environment shows, and why it does not settle it:
- Compute looks like the 1 GB class: `max_connections=60`, `shared_buffers≈280 MB` (about a quarter of 1 GB) **[verified]**. That is Micro-sized, which points to a paid compute credit (Pro) **[inference]**.
- But `supabase backups list` returns **no daily backups** on a seven-month-old project whose WAL-G flag is on, and point-in-time recovery is off **[verified]**. Pro includes seven days of daily backups, which points to Free **[inference]**.

**Exact check (one minute, yours):** open `https://supabase.com/dashboard/org/qrmtiotyjscbiebovlxc/billing` and read the plan name, plus the project's compute size under Settings, Infrastructure. Everything below is priced for both outcomes.

## 2. Exact expected cost (Supabase pricing page fetched 2026-10-26; prices may have changed since)

| Item | Price |
|---|---|
| Pro plan | from $25/month per organisation, includes $10/month of compute credit (covers one Micro) and an 8 GB disk per project |
| Compute | Micro $10/month; Small $15/month |
| Extra disk | $0.125/GB (the whole `public` schema is 181 MB with indexes; no overage) |
| Daily backups | included on Pro, 7 days |
| Point-in-time recovery | add-on, $100/month per 7 days of retention (not needed for staging) |
| The page's own example | a Pro organisation with two Micro projects: $25 + $10 + $10 − $10 = **$35/month** |

| If the organisation is on | Staging adds | Total organisation cost |
|---|---|---|
| **Pro** (dev on Micro) | +$10/month (Micro) or +$15/month (Small) | $35 or $40 per month for two projects |
| **Free** | $0 only if a second free project is allowed and acceptable; **not recommended** for this purpose [not verified this session: the free plan's project limit and its pausing of idle projects] | upgrading to Pro for staging: **$35/month** (Micro + Micro) or $40 (staging on Small); versus $0 today |

Recommended: **Small** for staging if the volume run is slow on Micro, for **one month**, so **$15 to $40 incremental** depending on the plan. Not included: the host for the backend process (any small always-on machine; not chosen), Expo push (free), optional SMS/e-mail (Termii bills per message).

## 3. Schema restoration method (exact)

Source: the verified backup `C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump` (SHA-256 `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a`), because the tracked migrations (156 files) cannot rebuild the live schema alone (`docs/INFRASTRUCTURE_ARCHITECTURE.md`, "untracked baseline") **[verified in the document]**.

1. Create the project (PostgreSQL 17.x, same region as dev, eu-west-1). Set a database password; keep it in your secret store, never in the repository.
2. Restore **only the schema sections**: `pg_restore --section=pre-data` then `--section=post-data`, both with `--no-owner --no-privileges`, and **never `--section=data`** (this brings in no dev rows). The `auth` schema, `auth.uid()` and the roles already exist in a new project, so the stub steps used in the restore test are not needed. Tools: the portable PostgreSQL 17.6 client already used (no installation).
3. Expect the benign `schema "public" already exists`. Anything else is a defect to read, not to ignore.
4. Verify against the numbers measured on dev: 148 tables, 49 functions, 462 constraints, 488 indexes, 363 policies, and the immutability triggers (`trg_prevent_ledger_mutation` on `ledger_entries`, `trg_prevent_state_history_mutation` on `state_history`), with all row counts 0. Then prove the ledger refuses `UPDATE` and `DELETE`, and that the anon key cannot read the money tables.
5. Apply the proposed migrations in order, each with its test already passing: `20261026000000_ledger_integrity_guards.sql`, `20261027000000_reconciliation_subject_key.sql`, `20261028000000_ef_debt_integrity.sql`; read each NOTICE.
6. Seed the curated reference data below, nothing else.

## 4. Curated reference-data allow-list (exact; from dev, read 2026-10-27)

| Table | Dev rows | Copy | Do not copy |
|---|---|---|---|
| `fee_rules` | 6 | **1**: "Group contribution platform fee" (applies_to `contribution`, active) | "Test flat withdrawal fee" and four `ZZ_TEST_OP_VERIFY` rules (inactive test rules). **No production withdrawal fee rule exists in dev**: create the intended fee (per the unit-economics decision) through the admin path, so staging also tests it |
| `rule_definitions` | 42 (31 distinct signatures, all active) | **31**: the highest `version` per (event_type, outcome_status, scope, intent_class) | older versions; `rule_definitions_history` |
| `risk_policies` | 2 | **2**: "Withdrawal manual review — default", "Utility manual review — default" | n/a |
| `data_retention_policies` | 9 | **9** | n/a |
| `admin_roles` | 64 | **5**: `Superadmin`, `compliance_officer`, `support_admin`, `risk_officer`, `dev_edition_super_admin` | 59 test roles (`zz_test_*`, `p0_bare_*`, `l17_bare_*`) |
| `referral_reward_policies` | 63 | **1**: the active "Referral reward — placeholder default" (keep it inactive until configured) | 27 inactive duplicate placeholders and 35 `ZZ_TEST` policies |
| `treasury_accounts` | 3 | **3** rows (reserve, settlement, float) at **balance 0** | dev's float balance of −₦573,079 (test residue) |
| `system_state` | 1 | **1**: `NORMAL` | n/a |
| `ledger_invariants` | 56 | **0** | run output, not configuration |
| Platform ledger accounts | `chiuba_operating` (−86,076), `mfb_mirror` (19), `suspense` (320,002) in dev | created at **zero balance** (the 2026-09-12 migration creates the first two with `INSERT … WHERE NOT EXISTS`; the suspense account has the same shape: system owner, null owner id) | dev balances |

Everything else (users, profiles, accounts, groups, transactions, ledger entries, debts, notifications, findings) is **not** copied. The exact row-by-row list should be reviewed against dev once more immediately before the copy (counts above are 2026-10-27).

## 5. Data isolation and the denied production reference

- No dev or production data is copied; separate keys; the ref goes into `backend/tests/guard/approved-test-targets.json` (`approvedProjectRefs`) only after you approve.
- **Denied production reference: none can be recorded today.** The organisation has exactly one project (Chiuba-dev) **[verified: `supabase projects list`]**; no production project exists yet. `pjvspgmciblnmmulkena` is already in `deniedProjectRefs` **[verified in the file]**. The production ref must be added to `deniedProjectRefs` the moment that project is created and before any live test or fixture script is allowed to run; the guard already makes a denied ref win over an approved one.
- Staging is recreated, not cleaned (the ledger forbids cleaning). Record its build date; rebuild before each acceptance run that needs a clean baseline.

## 6. Administrator and device requirements (for the alert proof)

- At least one **real person** with an `admin_users` row, `is_active`, in staging. Staging must page only real people: dev has 59 active admin rows, of which 24 carry test-style e-mails **[verified]**; none of those may exist in staging.
- That person's phone (the project's primary test device is an iPhone) with the app installed (dev client or TestFlight), logged in as that admin, with a **registered device token** (`device_tokens`) and notification permission on.
- Real push: `PUSH_MOCK_MODE=false` and a valid `EXPO_ACCESS_TOKEN` in staging only. SMS/e-mail stay mock unless you want those channels proven too (then Termii credentials and `SMS_MOCK_MODE`/`EMAIL_MOCK_MODE=false`).
- The notification worker running against staging, so `notification_deliveries` reaches `sent` and `delivered`.
- The person is present at the test time and confirms the exact title and the time of arrival. Command: `verify_admin_alert_delivery.ts --confirm-send` (guarded; refuses dev and production). A database row alone is not accepted as proof.

## 7. Unattended scheduler requirements

- One always-on host (not a laptop that sleeps) running the backend with the scheduler **on** (`SCHEDULER_ENABLED` not `false`) from before 01:55 until after 04:30 WAT (00:55 to 03:30 UTC) on at least **two consecutive nights**; a process manager that restarts it; the system clock correct (jobs run in `Africa/Lagos`).
- Staging `NODE_ENV`/`APP_ENV` not `production`; `VFD_MOCK_MODE=true`; service-role key and the two encryption keys new and stored in the host's secrets.
- Volume sized to dev (about 10,000 accounts, 20,000 ledger entries, 16,000 transactions) so runtimes mean something, generated by the app's own flows against the empty project.
- Before the first night: `measure_reconciliation_runtimes.ts --repeat 3` (all 11 checks, budgets with 2x headroom). After each night: `verify_scheduler_evidence.ts <WAT date>` (one run per job, on time, inside its timeout, no overlap, all 11 checks completed). The 04:15 watchdog must also be seen to alert if a check is more than 30 hours stale (tested in unit tests only so far).
- Nobody touches the process during the window; evidence is the scheduler's and engine's own run logs.

## 8. What staging would enable (all currently blocked)

1. Runtimes of the 11 checks at production-shaped volume. 2. Two unattended nights. 3. A critical alert reaching a real admin phone. 4. The live (non-isolated) test suite, 60 files that cannot run anywhere today. 5. The three proposed migrations and the recovery and debt fixes proven end to end. 6. A clean-slate reconciliation (derivability, full-coverage transaction check, mock-provider settlement) without historical debris.
Still **not** enabled: real-provider settlement/amount verification and a real provider balance for N7 (needs a provider capability and VFD access).

## 9. Approvals needed before creating it

1. The plan and compute size (after you read the billing page) and the monthly cost above.
2. The host that runs the backend and worker.
3. The admin and device.
4. The schema method (sections 3) and the reference allow-list (section 4), including how the withdrawal fee rule will be created.
5. The production project reference, when that project exists.
