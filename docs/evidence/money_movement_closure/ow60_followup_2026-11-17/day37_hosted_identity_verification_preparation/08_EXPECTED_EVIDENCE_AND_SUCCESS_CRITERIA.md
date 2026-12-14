# 08. Expected evidence and success criteria (PREPARED)

## Evidence the executed plan must produce (none exists yet)
| File (written at execution) | Content | Produced by |
|---|---|---|
| `approvals_received.txt` | the founder's exact approval wording per A-id, with date and artifact hash | founder / engineer |
| `sql_M_before.json` | section M + W output before the migration (W-0) | A1 |
| `sql_M_after_migration.json` | same after apply (W-1, pilot present, grants, old-function md5s) | A2 |
| `probe_log.txt` | the script's output, one line per case | A3 |
| `sql_W_after_probe.json` | W-2 | A3 |
| `comparison.txt` | W-0 vs W-1 (differences = pilot objects only), W-1 vs W-2 (**no differences**) | engineer |
| `findings.md` | each hosted unknown (U-01..U-07, G-2..G-4) marked VERIFIED / FAILED / NOT TESTABLE with the line that shows it | engineer |
| `SHA256SUMS.txt` | hashes of all of the above | engineer |

## Success criteria: the hosted gates
| Gate | Passes when | Evidence line |
|---|---|---|
| **1. Claims reach PostgreSQL** | P1 = 200 (the helper returns only after reading `request.jwt.claims`) | `P1 ... http=200 ... AS_EXPECTED` |
| **2. Real DB role is `authenticated`** | P1 = 200 (the helper refuses unless `current_setting('role')` is `authenticated`) **and** N1/N1b (anon) and N2 (service) are refused | P1, N1, N2 |
| **3. Publishable key works as `apikey` with a forwarded user JWT** | P1 = 200 with `apikey` = publishable key | P1 |
| **4. Genuine founder session carries aal2** | local token check `aal2=true` **and** P1 = 200 **and** N6 (aal1) refused with `aal2_required` | LOCAL line, P1, N6 |
| **5. `exp` present, numeric and valid** | local check `exp_is_number=true exp_in_future=true` and P1 = 200 (a past or missing `exp` would have been refused, though only an unexpired token reaches the function on hosted) | LOCAL line, P1 |
| **6. Subject = the real founder** | `user_id_matches_expected=true` (P1) and P2 still the founder | P1, P2 |
| **7. Exactly one active administrator row** | P1 = 200 (the helper counts and refuses 0 or >1) and B1 = 0 | P1, M1 |
| **8. Bypasses refused** | N1, N1b, N5, N5b, N5c, N5d, and every supplied N2/N3/N4/N6 = refused, none 2xx | probe_log |
| **9. No write** | W-1 equals W-2 in every field | comparison.txt |
| **10. No fallback to service role** | N2 refused (if A4 given) **and** no-token cases refused; plus the Day 36 source guards | probe_log, Day 36 report |
| **11. No credential in evidence** | the scan finds nothing | scan output in `findings.md` |

**Overall pass:** gates 1-9 and 11 pass. Gate 10's N2 may be "not run" if A4 is withheld; then gate 10 is reported **partially verified** (no-token cases + source guards), never as fully verified.

## What a pass would NOT prove (state this in `findings.md`)
* **N7 (malformed or missing claims in a validly signed token) is not testable on hosted.** It stays "verified locally only".
* The explicit `exp` check inside the helper is not reachable through PostgREST on hosted (the gateway rejects expired tokens first). Evidence for item 5 is presence/validity, not the refusal branch.
* One founder, one session, one moment in time. Token lifetime variation, signing-key rotation and other staff accounts are not covered.
* `staff_revoke_member` is **not** exercised on hosted; its hosted behaviour is unverified. The backend routes are not exercised on hosted.
* Production is unverified. Chiuba-dev only.

## Failure is also a result
If a gate fails, the evidence is the exact status/code/reason and the stop condition number from file 07. A failed gate is reported as failed, not worked around.
