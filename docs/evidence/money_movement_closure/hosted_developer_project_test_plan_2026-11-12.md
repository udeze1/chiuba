# Hosted developer-project test plan — `admin-security.e2e` (MFA) and `dev-tools.e2e` — 2026-11-12

Status: **NOT EXECUTED. Awaiting founder approval and a project decision.** Neither outstanding assertion is passing, and neither is marked as passing. Evidence level today: local twopin-tested 14/15 and 11/12 (fresh runs 2026-11-12). Nothing in this plan touched a hosted project.

## The two assertions and why each cannot pass locally
| Assertion | Why it fails locally | What it needs |
|---|---|---|
| `admin-security.e2e` › multi-factor authentication › "is enforced when required, can be enrolled, and the second factor unlocks admin routes" (502 at enrolment) | The local auth shim has no Supabase MFA endpoints (`/factors`, `/challenge`, `/verify`, AAL2 session tokens). The test enrols a real TOTP factor, verifies a wrong and a right code, and checks that an AAL1 (password-only) session is refused. No Docker and no Go toolchain exist on this machine, so a real GoTrue cannot be started locally | A real Supabase Auth with TOTP MFA enabled (hosted Auth has it available by default) |
| `dev-tools.e2e` › access › "needs an admin with the dev_tools permission" (`databaseIsDeveloperProject` is false) | `environmentIsolation.ts` reports `databaseIsDeveloperProject` only when the project ref of `SUPABASE_URL` is in `DEVELOPER_SUPABASE_REFS`, which today contains exactly one ref: Chiuba-dev (`pjvspgmciblnmmulkena`) | `SUPABASE_URL` that names a registered developer project |

## A conflict between two reviewed rules (the real decision)
`backend/tests/guard/approved-test-targets.json` lists `pjvspgmciblnmmulkena` (Chiuba-dev) as **DENIED** for tests ("fixtures from earlier test runs ... filled it with ~4,400 meaningless reconciliation findings"), and `approvedProjectRefs` is **empty on purpose**. At the same time Chiuba-dev is the only registered developer project. So the `dev-tools` assertion cannot pass against any project the test guard permits. Running it against Chiuba-dev would require weakening the denial, which this plan does not do and the founder has not authorised.

## Options
| Option | What it means | Persistent changes | Risk | Recommendation |
|---|---|---|---|---|
| **A. A new, disposable hosted developer project** | Founder creates a separate Supabase project (free tier is enough), applies the tracked migrations to it, gives the backend its URL and keys. A reviewed change adds its ref to `approvedProjectRefs` (tests) and to `DEVELOPER_SUPABASE_REFS` (developer edition), never to Chiuba-dev's denial | Only in the disposable project: test auth users (`zz-test-notif-*@chiuba.test`), their profiles/accounts, 5-6 test admin roles and admin rows (deactivated at the end), TOTP factors, append-only audit rows | Low: nothing shared with Chiuba-dev or production; a second project is a cost and a credential to protect | **Recommended** |
| B. Run only the two assertions against Chiuba-dev | Needs removing Chiuba-dev from the denied list, ALLOW_LIVE_TESTS=1, and the project-ref check | Same kinds of rows, in the shared development project that already holds ~16,000 transactions of historical evidence | Medium: contaminates the project the founder uses to judge integrity; reverses an explicit safety decision | Not recommended |
| C. Accept both as environment-specific and keep them out of the local gate | Document them as "verified only on a hosted developer project"; keep them open | None | None, but the MFA enforcement for the Command Center is then unproven end to end | Acceptable only as an interim |

## Test plan for option A (when approved)
1. Founder creates the project and supplies the URL/keys through the backend `.env` only (never in chat). Confirm the ref, that it is not production and not Chiuba-dev, and record it.
2. Apply the tracked migrations (the baseline plus every file in `supabase/migrations/`) to it under the migration protocol; verify the catalog against the local twopin database.
3. Reviewed change: add the ref to `approvedProjectRefs` and to `DEVELOPER_SUPABASE_REFS`. Do not edit the denied entry.
4. Run exactly two things, one at a time: `admin-security.e2e` (all 15; the MFA test enrols and verifies a real TOTP factor and checks AAL1 refusal) and `dev-tools.e2e` (all 12). Real Supabase Auth must have TOTP MFA enabled in the project's Auth settings.
5. Afterwards deactivate every test admin (verify `is_active=false` before deleting any credentials file), leave the audit rows (append-only), and record exact counts and the project ref in this folder. Report as **Hosted developer-project-tested**, kept separate from every local result.
6. Neither run touches the payment provider (mock mode stays on), production, or Chiuba-dev.

## What is needed from the founder
(1) Choice of option A, B or C; (2) for A: a new project and its credentials placed in the backend `.env`, and written approval of the two reviewed code/config changes; (3) confirmation that persistent test rows (including append-only audit rows) in that project are acceptable. Without these, both assertions stay **Blocked / Awaiting approval**.

## What this plan does not claim
It does not claim MFA works in the Command Center (the browser MFA flow was not exercised anywhere; `ops-dashboard/e2e/mfa.cjs` exists for it and also needs real Supabase Auth). It does not claim the developer-project check is wrong: the logic itself is covered by `devEdition/boot-isolation.test.ts` locally, which is a different thing from the failing end-to-end assertion.

## Addendum (2026-11-12, second mandate): cost, access and isolation requirements for option A
**Still not created, not approved, not executed.** The Supabase CLI shows exactly one project in the account's organisation (Chiuba-dev) and does not expose the billing plan, so what a second project costs cannot be determined from here.
- **Cost:** a new project may fall inside the organisation's free allowance or may be billed; Supabase limits the number of active free projects per organisation, and paid compute, daily backups and point-in-time recovery are paid features. **The founder must read the organisation's plan and the current prices on the Supabase billing page before approving.** I have not created a project, changed a plan or enabled a paid feature.
- **Access needed:** the founder creates the project (dashboard, or `supabase projects create <name> --org-id qrmtiotyjscbiebovlxc --region eu-west-1 --db-password <chosen by the founder>`; the password never goes in chat) and places the new `SUPABASE_URL`, service-role key and anon key only in the backend `.env` of a disposable working copy.
- **Isolation rules to keep:** the new ref goes into `approvedProjectRefs` (tests) and `DEVELOPER_SUPABASE_REFS` (developer edition) through a reviewed change; Chiuba-dev stays on the denied list; `ALLOW_LIVE_TESTS=1` is set only for the two runs; `VFD_MOCK_MODE=true` and `OTP_MOCK_MODE=true` stay on; production credentials are never present.
- **Data needed in the project:** the tracked migrations only (Stage 3 baseline plus every file in `supabase/migrations/`); no copy of Chiuba-dev data; disposable data only. Auth must have TOTP MFA enabled.
- **Persistent effects to accept:** test auth users, accounts and profiles, test admin roles (deactivated afterwards) and append-only audit rows that cannot be removed; the whole project can be deleted afterwards if the founder wants the rows gone.
- **Bonus:** the same project would serve as the clean launch rehearsal baseline described in `chiuba_dev_baseline_decision_paper_2026-11-12.md` (option C).

## Addendum: could the MFA assertion run without any hosted project? (investigated 2026-11-12)
Only by running a real GoTrue (Supabase Auth) locally. This machine has no Docker and no Go toolchain, and Supabase publishes GoTrue as a container image and as Go source, not as a ready Windows binary. The only route is: download a Go toolchain, build Supabase Auth from source, point it at the local disposable database's `auth` schema, and run `admin-security.e2e` against it. **Not done**: it adds an unreviewed third-party download and build to the test environment, and a locally built GoTrue is not the hosted Supabase Auth service, so a pass would be "real GoTrue behaviour on a disposable database", a useful but weaker claim than option A. If the founder prefers to avoid any new hosted project, this is option E and needs explicit approval for the toolchain download. `dev-tools.e2e` cannot be satisfied this way at all (it needs a registered developer project reference, not an Auth server).
