# CHiUBA Developer Edition

One codebase, two editions. The Developer Edition is **the same code** as production, pointed at
**separate infrastructure** (its own Supabase project, mock payments, test accounts). The only
differences are configuration, permissions and data. There is no second copy of the app.

## Honest status (read first)

- Today only one Supabase project exists (`Chiuba-dev`, ref `pjvspgmciblnmmulkena`). It is the
  Developer Edition's database. **No production project, hosting or CI run exists yet**, so
  two-environment parity has been built and unit-tested but never observed live.
- When production is created it must be a *different* Supabase project. The boot guard refuses to
  start production against a developer project, and the developer edition against any unregistered one.

## The environment model

| Setting | Developer Edition | Production |
|---|---|---|
| `APP_ENV` | `development` | `production` |
| Supabase project | a ref listed in `DEVELOPER_SUPABASE_REFS` (`backend/src/lib/environmentIsolation.ts`) | a different project |
| `VFD_MOCK_MODE` | `true` (if `false`, URL must be the VFD sandbox host) | must be `false` |
| `DEV_TOOLS_ENABLED` | `true` | refused at boot |
| `OTP_MOCK_MODE`, rate-limit bypass | allowed | refused at boot |
| Mobile app | variant `development` ("CHiUBA Dev", id `app.chiuba.dev`, banner, no OTA) | `app.json` exactly |

`enforceEnvironmentIsolation()` runs at boot, before anything else. A wrong combination makes the
server exit with a plain-language reason. Tests: `backend/tests/devEdition/environment-isolation.test.ts`
(rules) and `boot-isolation.test.ts` (the real server refusing to start).

## How code stays in sync

1. `master` is the single source of truth. Nobody edits a separate "dev copy".
2. Every change goes through CI (`.github/workflows/ci.yml`): typechecks, isolation tests, and a
   check that the production app config is still byte-identical to `app.json`.
3. The Developer Edition deploys from `master` (automatic once hosting exists).
4. Production deploys **only** a tagged release that was already running in the Developer Edition and
   that a person approved: `git tag release-YYYY-MM-DD` on a commit dev has run. Never auto-deploy.
5. Environment settings and secrets are never in git (`.env*` ignored). Templates:
   `backend/.env.development.example`, `backend/.env.production.example` (names only).
6. Customer data is never copied into dev. Dev data is created by the simulation tools.
7. Proof both run the same code: `node scripts/check-parity.js <dev-api-url> <prod-api-url>`
   compares the git commit each reports on `/health` (`version`). Different commits are expected only
   while a release is being promoted.

Dev-only code cannot leak: the `/dev` routes are `require`d only when `developerToolsAllowed()` is true,
and the mobile bundle contains no simulation code, only the banner and config variant.

## Launching

Backend (developer edition):

```
cp backend/.env.development.example backend/.env   # fill in the developer project values
npm run dev:edition
```

Dashboard: `cd ops-dashboard && npm run dev`. Sign in as an admin with the `dev_tools` permission
(super admins have it). The yellow strip shows the environment; the **Developer Edition** page appears
in the sidebar only when the backend reports developer tools are on.

Phone app: `npm run dev:app` (Expo Go or dev client) with `EXPO_PUBLIC_API_BASE_URL` set to your dev
backend. For an installable build: `eas build --profile developer-edition`.
It installs next to the real app (different id) and shows a "Developer Edition" banner.

## What you can do

On the Developer Edition page: run presets (starter, mid-rotation, defaults with Emergency Fund cover,
full rotation), play the next cycle of any simulated group, create test users (funded with ₦10,000 of
labelled test money), refresh group statistics/charts, open a group in the Economics and Operate views,
and archive all simulated groups. Created users get an email/password you can use to sign in on the phone
app; join a simulated group with its invite code. Real accounts can also be registered with the mock OTP `000000`.

Everything is labelled: users and groups start with `DEV ·`, transactions carry
`metadata.devSimulation=true`, references start `DEVSIM-`. Every action is written to the audit log.

## Limits (by design)

- The simulation drives the **real** ledger RPCs, fee engine, cycle scheduler, missed-contribution
  detector, payout engine and Emergency Fund logic. It bypasses route-level checks (device binding,
  request signing, rate limits, Trust/KYC gates) and does **not** emit notifications or behavioural signals.
- **Reset archives, it does not delete.** The ledger is immutable at the database level for every role,
  so a reset dissolves "DEV ·" groups and appends `[archived]`. Only groups created by the tools can be acted on.
- No real money can move: the provider is mock, and the boot guard refuses a live provider endpoint in dev.

## Adding a new developer project

Add its ref to `DEVELOPER_SUPABASE_REFS` in `environmentIsolation.ts` through a reviewed change.
Never add a production ref.

## Quick start (verified 2026-10-09)

1. Backend: `npm run dev:edition` (from the repo root). Health: `http://localhost:3000/health` shows `"edition":"development"`.
   The launcher watches only `backend/src`, so editing scripts or tests does not restart the server
   (a restart loses in-memory simulation jobs).
2. Dev admin (dashboard login): `cd backend && npx ts-node --transpile-only scripts/dev_edition_admin.ts`
   creates or resets `dev-admin@chiuba.dev` (all permissions, developer database only; it refuses to run
   anywhere else) and prints a fresh random password. Re-run it any time to get a new password.
3. Dashboard: `cd ops-dashboard && npx vite --host 127.0.0.1`, then open `http://127.0.0.1:5173`.
   Sign in, open **Developer Edition** in the sidebar. MFA is not required outside production.
4. Phone: `npm run dev:app` starts Expo with the Developer Edition variant. Phone and computer must be
   on the same network (the app derives the backend address from Metro). Scan the QR code with Expo Go.
   Sign in as a simulated user (email and a random per-user password, both shown on the Developer Edition page when the user is created).
   A separately installed "CHiUBA Dev" app needs a cloud build: `eas build --profile developer-edition --platform ios`
   (requires an Expo login and, for iPhone, an Apple Developer account to register the device).
5. Browser check of the dashboard journey: `DEV_ADMIN_PASSWORD=... node ops-dashboard/e2e/dev-edition.cjs`.

## Founder access to Chiuba-dev (verified 2026-11-06)

Everything below is the existing supported workflow; nothing was added or bypassed. All commands run from the repo root `C:\Users\DELL\chiuba` in PowerShell or Git Bash.

1. **Backend (Chiuba-dev):** `npm run dev:edition`. Needs `backend/.env` filled with the developer project values (it already exists on this machine; names only: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `NODE_ENV=development`, `APP_ENV=development`, `OTP_MOCK_MODE=true`, `VFD_MOCK_MODE=true`, `SMS_MOCK_MODE=true`). The service-role key lives only in the backend, never in the app. Verified: it boots against the developer project, refuses a mismatched environment (`environmentIsolation.ts`), and the unconfigured SMS hook answers 500.
2. **Confirm it is Chiuba-dev, not production:** `curl http://localhost:3000/health` must show `"env":"development"`, `"edition":"development"`, `"paymentMode":"mock"`, `db.status "ok"`. Production does not exist yet. In the app, the "Developer Edition" banner is visible (variant `development`, app name "CHiUBA Dev").
3. **App:** in a second terminal `npm run dev:app` (Expo with the Developer Edition variant). Scan the QR code with Expo Go on the iPhone; phone and computer must be on the same Wi-Fi (this machine's LAN address was 192.168.0.130; the app derives `http://<that address>:3000` from Metro automatically). Off the home network only: set `EXPO_PUBLIC_API_BASE_URL` to a reachable backend URL.
4. **Prerequisites:** Node and the repo's `node_modules` installed, Windows firewall allowing Node on port 3000 and 8081 for the phone, the phone on the same network, free RAM (this machine has 3.9 GB: close other apps).
5. **Legitimate login, two supported routes:** (a) *Register a real dev account in the app:* enter a Nigerian phone number; in development the mock OTP `000000` is accepted (a development-only convenience that the boot gate refuses in production), then complete onboarding with test BVN/NIN values (mock KYC provider). (b) *Simulated users with email and password:* start the dashboard (`cd ops-dashboard && npx vite --host 127.0.0.1`), create the dev admin with `cd backend && npx ts-node --transpile-only scripts/dev_edition_admin.ts` (it creates or resets `dev-admin@chiuba.dev`, refuses to run outside the developer database, prints a fresh random password), open **Developer Edition**, create a test user (funded with labelled test money) and sign in on the phone with the email/password shown. I did **not** run either of these on your behalf, so no account or privilege was created.
6. **Not yet done / needs you:** a founder account does not exist until you register one (route a) or create one (route b); no real SMS arrives in development (OTP is the mock code; `SMS_MOCK_MODE=true`); full onboarding on a real phone is the deferred device-testing stage.

## Reconciliation findings (fixed 2026-10-09, authorized)

Running reconciliation over simulated data exposed three real defects in `reconciliation.ts`, now fixed:

- A payout that repays Emergency Fund debt (one pool debit, two credits) was reported as unbalanced. The check now expects two credits when `metadata.deducted_for_debt` is set, and verifies the amounts add up and that a credit of the deducted amount exists.
- `checkLedgerBalance` read only the first 1,000 of 11,496 accounts (PostgREST row cap). It now pages through every account, looks up last entries in batches of 25, and writes items in bulk. One failed lookup now fails the check instead of raising a false critical. A full pass over all 11,496 accounts takes about 450 s.
- A labelled simulated Emergency Fund reserve (a `devSimulation` deposit with the exact developer-tools note) now counts as a legitimate inflow in the group pool / Emergency Fund check. Real groups cannot have one.

Remaining noise, not from the Developer Edition: 13 deliberate Sep-21 `ZZFAKE` fixture accounts (fake ₦777 ledger entries), leftover null-reference `emergency_fund_disbursement` fixtures from the ownership-attribution test, stuck `ZZPAY-` rows, and mock-mode mfb_mirror/VFD balances.

Not fixed: `checkUnbalancedTransactions` only inspects the latest 500 transactions, and `checkGroupPools` reads groups unpaged.
