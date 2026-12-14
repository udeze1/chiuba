# 06. Required approvals and credentials checklist (PREPARED; no approval is given or assumed)

Direction is not approval. Each approval below must be given **explicitly, for that step only**, by the founder (or in writing by whoever the founder has delegated that specific step to). An approval for one step does not carry to the next.

## Approvals
| ID | Boundary crossed | Exactly what is authorised | What is NOT authorised | Needed before |
|---|---|---|---|---|
| **A1** | Hosted **SQL read** on Chiuba-dev | Run `hosted_readonly_checks_PREPARED_NOT_RUN.sql` (read-only transaction, counts/booleans/hashes) at S1, S6 and (if ever) after a rollback | any write; any query returning names, emails, phones, ids, factor ids | S1 |
| **A5** | Hosted **sign-in / Auth read** by the founder | The founder's own normal login and, if wanted, `GET /admin-mfa/status`; obtaining the aal2 session | enrolling, unenrolling or resetting a factor; any account/settings change; reading anyone else's data | S2 |
| **A2** | Hosted **schema write** on Chiuba-dev | Apply `20261122090000_staff_identity_pilot.sql` (hash `729420ba…0b27`) with the Day 31/32 method (`supabase db query --linked -f` plus `migration repair`; **never `db push`**), after the precondition (B1) is confirmed 0 | any other migration; any data change; production | S3 |
| **A3** | Hosted **API calls** (GET `staff_whoami`) | Run the probe script (P1, P2, N1, N1b, N5\*, N6, N3, N4) and the W fingerprint | `staff_revoke_member`; any POST/PATCH/DELETE; a retry with other credentials; production | S4, S6 |
| **A4** | Use of the **secret key** for one negative control | Place the secret key in the `apikey` header of ONE request (N2) from the founder's terminal | using it for anything else; storing/printing it; any other request with it | S5 (optional) |
| **A6** (later, not now) | Backend end-to-end test with `SUPABASE_PUBLISHABLE_KEY` set | outside this plan | | a future task |

Each approval should name: the step id, the project (`pjvspgmciblnmmulkena`), the artifact hash, and the date. Record the approval text in the evidence folder (`approvals_received.txt`, written when given; **empty today**).

## Credentials and environment (names only; values are never shown, logged, committed or pasted into chat)
| Need | Name | Where it comes from | Handling |
|---|---|---|---|
| Hosted project URL | `PROBE_SUPABASE_URL` | the project's API URL (host must be `pjvspgmciblnmmulkena.supabase.co`; the script refuses any other host) | not secret |
| Publishable key | `PROBE_PUBLISHABLE_KEY` | dashboard, API keys. Must start `sb_publishable_` (the script refuses `sb_secret_`). **It is not defined in `backend/.env`; this plan does not add it there** | designed to be public, still not logged |
| Founder aal2 access token | `PROBE_FOUNDER_TOKEN` | fresh aal2 session (see `04_...`) | hidden-input prompt; terminal memory only; closed afterwards |
| Founder's auth user id | `PROBE_EXPECTED_USER_ID` | founder's own record | personal data; never printed |
| aal1 token, customer token, expired token | `PROBE_AAL1_TOKEN`, `PROBE_CUSTOMER_TOKEN`, `PROBE_EXPIRED_TOKEN` | see `04_...`; customer = an existing **test** account, never a real customer | memory only. A case without its token is recorded as SKIPPED, never faked |
| Secret key (A4 only) | `PROBE_SECRET_KEY` | the founder's own secret store | hidden input; used for exactly one request; **no rotation is requested or needed** |
| Supabase CLI login/linking for A1/A2 | existing Day 7/Day 32 method | the founder's existing CLI session | unchanged; no token printed |

## Handling rules (apply to every step)
* Never type a token or key into this chat, a ticket, a file or a URL. Never commit one. Never run the probe with tokens on the command line (they would enter shell history and process lists).
* Do not rotate, regenerate or replace any credential. If a credential is exposed by accident, **stop and tell the founder**; rotation is then the founder's decision, not part of this plan.
* Evidence contains outputs of the script and SQL only (codes, counts, booleans, hashes). Search the evidence for `eyJ`, `sb_secret_`, `sb_publishable_`, `@`, and long digit strings before hashing; fix and re-scan if any is found.
