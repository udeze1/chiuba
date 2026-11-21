# 03. Dashboard URL and startup instructions (for use AFTER founder approval; NOT yet run)

**URL:** `http://127.0.0.1:5173` (dashboard). It talks to the backend at `http://localhost:3000`. If the browser page cannot reach the backend, open it as `http://localhost:5173` instead.

**Approval needed first.** Running the backend writes to hosted Chiuba-dev (file 02). Approve "start the Developer Edition backend against Chiuba-dev for founder sign-in" explicitly before doing this. To keep writes minimal, start it with the scheduler off.

## Start (two PowerShell windows)
Window 1, backend (scheduler off so no cron jobs run):
```
cd <CHIUBA_REPO>
$env:SCHEDULER_ENABLED = "false"
npm run dev:edition
```
Check `http://localhost:3000/health` shows `"env":"development"` and `"edition":"development"`.

Window 2, dashboard:
```
cd <CHIUBA_REPO>\ops-dashboard
npx vite --host 127.0.0.1
```
Open `http://127.0.0.1:5173` in ONE browser tab.

## Sign-in today
**There is no login for you yet.** Do not use `dev-admin` or any shared dev credentials, and do not run `backend/scripts/dev_edition_admin.ts`. Your own staff login must be provisioned first (file 05). Starting the servers before that gives you a sign-in page you cannot use.
