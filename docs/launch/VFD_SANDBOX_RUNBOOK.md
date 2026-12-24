# VFD DEV sandbox: how to run it, what it proves, how to stop it

Decision D-MF-16 (approved 2026-11-11). **Sandbox only. Never production. Mock mode stays the default everywhere.**

## The switches (all must be true, or every live VFD call is refused as "not sent")
| Condition | Why |
|---|---|
| `VFD_MOCK_MODE=false` | Leaves mock mode. Supplied to ONE process only; **never written to `backend/.env`** (which keeps `VFD_MOCK_MODE=true`). |
| `VFD_SANDBOX_LIVE=true` (exactly) | A second, explicit switch. `"TRUE"`, `"1"` or unset all refuse. |
| `VFD_BASE_URL` host is exactly `api-devapps.vfdbank.systems` over https | Production (`api-apps...`), look-alike hosts, user-info URLs, plain http and odd ports are refused. The HTTP client enforces this on **every** request, so scripts cannot reach production either. |
| `NODE_ENV` is not `production` | Always refuses in production. |
| Credentials present | Read from `backend/.env` locally; never printed or stored in evidence. |

Code: `backend/src/lib/payments/vfdSandboxGuard.ts` (the rules), `vfdLive.ts` (live operations and the answer-to-outcome mapping), `vfdHttpClient.ts` (HTTP, DEV-host check on every call), `VFDPaymentProvider.ts` (delegates only when the switches pass). Boundary tests: `tests/transactions/vfd-sandbox-boundaries.isolated.test.ts` (31 tests, in the isolated manifest).

Sandbox answers are labelled `[VFD DEV sandbox - not settlement evidence]` in the provider message, so they cannot be mistaken for production settlement.

## Start the end-to-end suite (local disposable ledger + the real VFD DEV API)
```
bash ~/chiuba-tools/s1live/run_vfd_sandbox.sh
```
It supplies the switches to that process only, points the ledger at the local disposable PostgreSQL (`twopin_rehearsal`; Chiuba-dev and production are never touched) and runs `tests/transactions/vfd-sandbox-e2e.sandbox.test.ts` through `vitest.sandbox.config.ts`. Without `RUN_VFD_SANDBOX=1` every test is skipped, so it cannot run by accident. Evidence: `docs/evidence/vfd_sandbox/` (one timestamped file per run; nothing is overwritten or deleted; no credentials or tokens are recorded).

## Stop
The suite starts and stops with the process. There is nothing to switch back: `.env` was never changed. To confirm: `grep VFD_MOCK_MODE backend/.env` still shows `true`.

## Inbound deposits and real VFD webhooks (NOT yet run: needs one manual step from the founder)
VFD delivers webhooks to a URL configured **in VFD's dashboard**, with a fixed header that VFD attaches verbatim (header `x-auth-token`, value `Bearer <VFD_WEBHOOK_SECRET>`; VFD does not sign the body). An assistant cannot change the dashboard. To run the real inbound test:
1. Start the sandbox backend locally and a temporary tunnel that forwards ONLY `/webhooks/vfd` (cloudflared is installed).
2. The founder pastes the tunnel URL (`https://<random>.trycloudflare.com/webhooks/vfd`) into VFD's "Configure webhooks" screen with the header above.
3. Create a sandbox account for a test customer, link it in the disposable database, trigger `creditSimulate`, and observe the real delivery, retry behaviour (first delivery answered 500 on purpose) and duplicates.
4. Shut the tunnel down and clear the URL in the dashboard.
Until then webhook behaviour is verified only with VFD's documented payload shapes delivered locally (labelled `local-only` in the evidence), not VFD-originated.
