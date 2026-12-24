# Dashboard browser checks (Playwright)

Real-browser checks of the Operations Dashboard against a real backend. They are
not part of `npm test` because they need a running backend, a built dashboard and
test admin accounts.

1. Start the API without cron jobs: `cd backend && PORT=3300 SCHEDULER_ENABLED=false RATE_LIMIT_DEV_BYPASS=true npx ts-node --transpile-only src/index.ts`
2. Build and serve the dashboard: `cd ops-dashboard && VITE_API_BASE_URL=http://localhost:3300 npm run build && npx vite preview --port 4173`
3. Create two test admins (one with permissions `{"*": true}`, one limited) with `createTestAdmin` from
   `backend/tests/helpers/adminApp.ts` and write `{ "super": {email,password}, "limited": {email,password} }` to
   `$E2E_DIR/admins.json` (password `TestPass123!`). Deactivate them afterwards.
4. `E2E_DIR=<dir> node e2e/verify.cjs super` visits every page and fails on error banners or console errors.
   `... verify.cjs limited` checks a limited admin: restricted pages (AML, STR, audit trail, AI findings) correctly return 403.
5. For MFA: restart the API with `ADMIN_REQUIRE_MFA=true`, then `E2E_DIR=<dir> node e2e/mfa.cjs` runs enrolment, wrong code,
   correct code, re-login and the refusal of a password-only session.

Needs the `playwright` package and a Chromium install (`npx playwright install chromium`).
