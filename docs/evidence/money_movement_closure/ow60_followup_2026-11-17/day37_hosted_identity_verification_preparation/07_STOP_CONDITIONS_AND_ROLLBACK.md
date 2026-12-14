# 07. Stop conditions and rollback considerations (PREPARED)

## The standing rule
If the hosted environment does not behave as expected: **stop**. Do **not** modify the function, weaken any identity check, change permissions, add a fallback, change a key, change MFA or settings, retry with another credential, or "try one more thing" to force a pass. Report the exact observation to the founder and wait.

## Stop conditions (any one halts the whole plan)
| # | Observation | Meaning | Action |
|---|---|---|---|
| 1 | Any approval missing for the next step | not authorised | do nothing further |
| 2 | Section M shows duplicate active admin rows (`m1 > 0`), a missing baseline object, or the pilot already present | precondition not met | do **not** apply; report counts only; **do not repair data** |
| 3 | TOTP disabled on hosted, or no verified factor for the founder | cannot obtain aal2 | stop; enabling/enrolling is a separate decision |
| 4 | The probe refuses to start (host mismatch, missing key, token not aal2, not enough time left) | a safety guard worked | fix the *input* (fresh session), never the guard |
| 5 | **P1 does not return 200** with the designed shape and the founder's id | hosted differs from local (claims not propagated, role not `authenticated`, key behaviour, aal/exp absent, ambiguity, no admin row) | stop; record status/code/reason only; do not alter the function or the key |
| 6 | P2 returns an id other than the founder's | **injected headers influenced identity: a critical finding** | stop immediately; treat the design as unsafe on hosted until investigated |
| 7 | Any negative case returns **2xx** or a body with identity fields | **critical: a bypass exists** | stop; do not repeat; escalate |
| 8 | Any **5xx** or a transport error | unknown state | stop; do not retry in a loop; capture the code only |
| 9 | W-2 differs from W-1 in any table | a write may have occurred | stop; investigate before anything else; this is the most serious non-security outcome |
| 10 | An exposed credential (printed, pasted, logged) | credential hygiene breach | stop; tell the founder; rotation is the founder's call |
| 11 | Memory/time overrun, tool crash mid-step | unknown | stop; verify state with the read-only SQL before resuming |

The probe script implements stops 4-8 mechanically (self-test S1-S4, S9, S11, S12). Stops 1-3, 9-11 are procedural and rest on the person running the plan.

## What "safe stop" leaves behind
* S1-S2, S4-S6 write nothing, so stopping there leaves hosted exactly as it was. The only hosted **writes** in the whole plan are S3 (the migration) and, at the founder's own hands, anything done in S2 (a normal sign-in creates a session; enrolling TOTP, if the founder chooses to, creates a factor).
* If a stop happens **after S3** and the migration has been applied: leave it in place if the function and grants are as designed and the cause of the stop is in the *probe* or the founder's token; roll it back (below) if the cause is unexpected behaviour of the migration itself (condition 6, 7, 9, or an unexpected unique-violation in normal staff operations).

## Rollback
1. Run `20261122090000_staff_identity_pilot.down.sql` by the same method as the apply (never `db push`).
2. `migration repair --status reverted 20261122090000`.
3. Run section R (read-only SQL): pilot functions and index absent; `m3_old_staff_functions_md5` equal to before; W equal to W-0.
4. Record the result. Nothing else needs undoing: the probe wrote nothing; the migration changed no data.
Tested locally only (restores baseline fingerprint exactly). Hosted rollback is **unproven until performed**, which is why the plan applies the migration and runs the probe in one sitting and never calls the write function.

## Preserving logs without exposing credentials or personal data
* The only log is `probe_log.txt` (script output) plus the SQL outputs. They contain codes, counts, booleans, key names and hashes. No tokens, keys, ids, emails, names, phone numbers or response bodies.
* Do **not** save raw HTTP traffic, browser dev-tools exports, terminal scrollback or Supabase log exports into the evidence folder (they contain tokens and personal data). If the founder views API logs, only the *count and status* of `GET staff_whoami` requests is transcribed.
* Before hashing, scan every file for `eyJ`, `sb_`, `@`, `Bearer`, and 8+ consecutive digits; fix, re-scan, then write `SHA256SUMS.txt`.
* Close the terminal that held the credentials; they were never written anywhere.
