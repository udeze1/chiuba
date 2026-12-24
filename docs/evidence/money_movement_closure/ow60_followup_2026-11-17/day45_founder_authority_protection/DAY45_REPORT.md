# Day 45: founder authority protection (local implementation + disposable-database validation)
Date 2026-11-20. HEAD 2d383b8, nothing staged/committed/pushed. No hosted or production access, no Supabase CLI, no backend/dashboard started, no account or invitation created.
Proposed migration `supabase/proposed/20261123090000_founder_authority_protection.sql` (+ `.down.sql`), applied ONLY to local disposable databases (opfund_verify_d45, _d45c, _d45r, _d45l; the last three dropped).
Results: failing-first SQL suite 36 pass / 39 fail BEFORE, 75/75 AFTER; real concurrent sessions K1-K4 + K2b all correct; rollback restores the exact catalog + function fingerprint; Day 36 pilot SQL 84/84; Day 34 route suite 41/41;
Day 36 live pilot 34/34; related isolated TS suites 168/168 + new route test 13/13; tsc clean. Day 25/28 SQL suites cannot run unchanged (their fixtures seat ghost auth users, the exact hole now closed): NOT re-run, superseded.
UNVERIFIED: hosted auth.users access by the function owner, hosted request.jwt.claims shape (Stage 3.2 gate G-2), live route cut-over of redemption to the JWT-bound function, hosted data preconditions (migration refuses if violated).
Full explanation was delivered in chat.
