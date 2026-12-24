# Day 47 summary (full report delivered in chat)
Local source + isolated tests only. No hosted access, no migration, no .env change, no account/invitation, no server start, no staging/commit.
Changed: src/lib/forwardedUserRpc.ts (PGRST303 + gateway-401 mapping), src/routes/staffActivation.ts (JWT-bound redemption), tests/security/staff-activation-jwt-redemption.isolated.test.ts (new, 42), forwarded-user-rpc test (+6 rows), admin-step1-routes test (one control updated), tests/isolation-manifest.json (+1).
Failing-first: the new test file against the previous route (git show HEAD copy): 37 of 42 fail. Now 42/42.
