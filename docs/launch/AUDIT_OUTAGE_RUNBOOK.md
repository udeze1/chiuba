# Audit outage: operator runbook

Status: written 2026-11-09 for the local / Chiuba-dev design. No production system exists yet; every command below must be adapted to the real hosting when it does. Nothing here has been exercised on production.

## What "audit outage" means here

By founder decision D-AUD-01, a money route will not move money unless its attempt record is written. If the audit table cannot be written, customers see **503 `AUDIT_UNAVAILABLE`** on transfer, withdraw, deposit, airtime, data, bill, contribution and Emergency Fund repayment; scheduled airtime and automatic payouts stop for that tick and retry on the next. **No money has moved for those requests.** This is the intended safe state, not data loss.

## How you will know

* `GET /admin/audit-ops/health` (permission `view_audit_health`): `recorded_audit_write_failures` rising, `trace_service_failures` rising, `last_detector_run` older than about 15 minutes.
* Log lines `[AUDIT FAILURE]` and `AUDIT_UNAVAILABLE` responses; `evidence_capture_failures` rows with `source_table = 'audit_logs'`.
* Customers or support reporting "service unavailable" on payments while balances and login still work.

## First ten minutes

1. Confirm it is the audit write and not the whole database: can the backend read `transactions`? Is the health endpoint answering? Is the database reachable (provider status page, connection count, disk full, a long lock on `audit_logs`)?
2. Do **not** disable the audit trigger, delete audit rows, switch the middleware off or edit code to let payments through. The requirement is no payment without its record. Any bypass needs the founder's written decision.
3. Tell support: payments are refusing safely, nothing is lost, balances are unchanged, retry later.
4. Fix the cause (free disk, release the lock, restore connectivity, fail over). Money routes resume by themselves when the write succeeds.

## After recovery

1. `audit_health_report`: check `open_attempts_without_outcome` and `open_unknown_outcomes`. Attempts that were in flight when the outage began may have no outcome record. The detector (every 5 minutes) turns them into findings after 15 minutes; it never marks a payment failed.
2. For each finding, open the trace (`GET /admin/trace/transaction/:id` or by request id, permission `view_financial_trace`; the read is itself audited). Decide from the **transaction and ledger** what happened: succeeded, failed, reversed, no money moved, or provider outcome unknown (then ask the provider). Resolve with a reason (`investigate_audit_discrepancies`).
3. Check `transactions_without_audit_record`: a non-zero value means money moved with no attempt record (should not happen while the route is fail-closed; investigate as a possible bypass or a pre-existing route).
4. Record the incident (start, end, cause, customer impact, findings resolved) in the incident log; if customer money was affected, raise it through the normal compliance route.

## What is NOT covered

* A database owner disabling triggers or editing audit rows directly is not prevented by the database; it is controlled by restricted production access. Suspected tampering: compare `audit_logs` against the hash-chained `events` and `ledger_entries` for the same transactions, and against the latest backup.
* Provider-side outages (VFD timeouts) are a different case: those payments are recorded as `unknown` and listed as findings until settled.
