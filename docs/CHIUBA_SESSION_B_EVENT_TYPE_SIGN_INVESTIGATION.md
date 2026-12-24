# Session B — `apply_treasury_event` versus `liquidity_event_sign`: event-type investigation (2026-11-30)

Session B (`20261118110500_treasury_balance_projection.sql`) is NOT installed. All tests below ran on a disposable local restore of BKP-2026-11-29-01 (data tests rolled back or in the disposable only); hosted reads were read-only.

## 1. Every event type
Allowed by the installed `liquidity_events_known_type` check (15): deposit_received, withdrawal_processed, utility_payment_processed, payout_disbursed, reversal_credit, reserve_funded, reserve_released, settlement_received, settlement_sent, reconciliation_adjust, provider_charge, provider_charge_reversal, opening_balance, manual_adjustment_credit, manual_adjustment_debit. Present in the database today: 5 (table below). Anything else is rejected by the database.

## 2. Full matrix
Legend: A = delta `apply_treasury_event` applies (installed function, today). S = `liquidity_event_sign` (what the Session B trigger and `treasury_float_derived` use). TS = TypeScript CREDIT/DEBIT sets in `treasury.ts` (fallback writer) and `treasuryDrift.signOf` (drift monitor). "Via A" = result of calling `apply_treasury_event` on the disposable DB with 100 naira.
| Event type | Account | Rows today / total | A | S | TS (treasury.ts / drift) | Via A today | Via A after trigger | Via `record_treasury_event` today / after trigger | Agree? |
|---|---|---|---|---|---|---|---|---|---|
| deposit_received | float | 27 / 121,221 | +1 | +1 | +1 / +1 | +100 | +100 | n.a. | yes |
| withdrawal_processed | float | 109 / 677,200 | -1 | -1 | -1 / -1 | -100 | -100 | n.a. | yes |
| utility_payment_processed | float | 45 / 20,100 | -1 | -1 | -1 / -1 | -100 | -100 | n.a. | yes |
| payout_disbursed | float | 1,125 / 7,397,520 | 0 | 0 | 0 (neutral) / 0 | 0 | 0 | n.a. | yes |
| reversal_credit | float | 7 / 13,000 | +1 | +1 | +1 / +1 | +100 | +100 | n.a. | yes |
| reserve_funded | reserve | 0 | +1 | +1 | +1 / +1 | +100 | +100 | n.a. | yes |
| reserve_released | reserve | 0 | -1 | -1 | -1 / -1 | -100 | -100 | n.a. | yes |
| settlement_received | settlement | 0 | +1 | +1 | +1 / +1 | +100 | +100 | n.a. | yes |
| settlement_sent | settlement | 0 | -1 | -1 | -1 / -1 | -100 | -100 | n.a. | yes |
| reconciliation_adjust | float | 0 | 0 | 0 | 0 (neutral) / 0 | 0 | 0 | n.a. | yes (both neutral by design: direction ambiguous) |
| provider_charge | float | 0 | 0 | -1 | not in TS sets / -1 | REFUSED (check `liquidity_events_evidenced_types`) | REFUSED | event written, counter NOT moved (0) / counter -100 | **differs in the rule only; unreachable through A** |
| provider_charge_reversal | float | 0 | 0 | +1 | not in TS sets / +1 | REFUSED (must name the charge it reverses) | REFUSED | charge+reversal net 0 both ways | differs in the rule only; unreachable through A |
| opening_balance | float | 0 | 0 | +1 | not in TS sets / +1 | REFUSED (effective-time guard) | REFUSED | refused on this account (must precede every event) | differs in the rule only; unreachable |
| manual_adjustment_credit | float | 0 | 0 | +1 | not in TS sets / +1 | REFUSED (evidence required) | REFUSED | event written, counter NOT moved / counter +100 | differs in the rule only; unreachable through A |
| manual_adjustment_debit | float | 0 | 0 | -1 | not in TS sets / -1 | REFUSED | REFUSED | event written, counter NOT moved / counter -100 | differs in the rule only; unreachable through A |
| (unknown type) | | | | 0 | | REFUSED (known-type check) | REFUSED | | n.a. |
History evidence: over all 1,313 real events the two rules give the SAME total, -563,079 (A rule -563,079; S rule -563,079).

## 3. Answers
1. **Where the functions differ:** only for the five evidence-only types (provider_charge, provider_charge_reversal, opening_balance, manual_adjustment_credit, manual_adjustment_debit). `apply_treasury_event` predates them and gives them 0; `liquidity_event_sign` gives them the economic sign.
2. **Can the difference ever produce a different result? Historical: no** (none of the five exist; both rules total -563,079). **Future through `apply_treasury_event`: no**, the database refuses those types there (evidence, linkage and effective-time constraints), so the shorter list can never be exercised. **Future through `record_treasury_event` (the evidenced path, no caller today): yes, and today it is the WRONG one:** it writes the event but does not move the counter (tests above, "today" column), so the counter would drift from the derived float; with Session B the trigger moves it by the sign rule, matching `treasury_float_derived` and `treasuryDrift.signOf`. So Session B removes a latent drift path rather than creating a difference.
3. **Intended convention verified against real semantics (production data):** deposit_received events reference deposit (18) and suspense-credit (6) transactions whose amounts equal the event amount and whose user wallet is credited: cash in, float +. withdrawal_processed (109) and utility_payment_processed (45) reference withdrawals and airtime/data whose user wallet is debited: cash out, float -. reversal_credit (7) references reversed withdrawals: cash that did not leave, float +; 6 reversed withdrawals also carry a withdrawal_processed outflow event, so outflow then reversal nets to zero (the seventh reversal event is the accepted 2026-08-05 duplicate, `treasuryDrift.ts`). payout_disbursed (1,125) references payouts that credit member wallets from group pool: an internal reallocation, float unchanged, which is why it is deliberately 0 in every rule. Convention confirmed.
4. **Historical observations I am NOT correcting** (reporting only): 1 deposit_received event points at a transaction of type `withdrawal`; 2 deposit_received events (1,554 naira in total, 2026-08-05) have reference_type `debug` and no transaction. Neither changes the conclusion above; both are part of the pre-existing, unproven history behind the accepted 15,500 and are recorded here as additional context. Not fixed.

## 4. Tests of the projection (disposable restored copy, trigger installed)
| Test | Result |
|---|---|
| Deposit, withdrawal, utility, reversal, reserve and settlement events through `apply_treasury_event` | exactly the matrix deltas, once each |
| Non-float events (reserve 250 recorded) | reserve account moves; float untouched |
| payout_disbursed / reconciliation_adjust | counter unchanged |
| Replay of the same reference | `applied=false`, no movement |
| Concurrency: 20 simultaneous deposits (+10) and 20 simultaneous raw event inserts (-5) | counter +100, derived +100, exactly as expected |
| Full-log rebuild per account | float: counter -577,779 vs rebuilt -562,279; reserve 250 = 250; settlement 0 = 0 |
| Accepted exception | counter minus derived = -15,500 before, during and after every test; the migration never rewrites the stored balance |
| Older writer: service_role counter UPDATE | permission denied |
| Rollback | trigger removed, UPDATE(balance) restored, balances unchanged |
(The disposable copy carries a few extra test events from earlier rehearsals, hence -577,779; the 15,500 difference is identical to live.)

## 5. Treasury writers after Session B
Only the integration backend (c221379 lineage; `treasury.ts` calls `apply_treasury_event`, trigger-aware) started through `run_integration_backend.js`. The older main-tree and OW-90/OW-94 worktree code, which updates the counter directly through `applyTreasuryDelta`, would fail with "permission denied" if started against Chiuba-dev after Session B; the database enforces this, not a convention. Evidence of no current live writer: Stage 4 report section D (no Edge Functions, auth hooks, webhook triggers or cron; no local tasks or processes; last financial write 2026-11-28 07:12 UTC).

## 6. Recommendation
The discrepancy does not block Session B and does not alter any historical or reachable result. Before approval, ONE hardening is optional and is yours to decide (not applied): change `apply_treasury_event` so its delta uses `liquidity_event_sign`, which would remove the duplicated rule list and any future divergence. That would be a new migration needing its own approval; I recommend recording it in `docs/RECOMMENDATIONS.md` and proceeding with Session B as written. Session B remains NOT approved and NOT installed.
