-- Operational Intelligence review, 2026-07-22.
--
-- operation_type_enum was live-missing 'data' — every other value in
-- backend/src/lib/outcomes.ts's OperationType union (deposit, withdrawal,
-- transfer, contribution, payout, airtime, bill) exists, but 'data' does
-- not, despite the code having called recordOutcome({ operationType: "data",
-- ... }) from utilities.ts's data-bundle purchase route since that route was
-- built. Confirmed live: operational_outcomes has 0 rows with
-- operation_type='data' (21 deposit, 5 withdrawal, 1 transfer, 18
-- contribution, 2 payout, 4 airtime, 2 bill — data-bundle purchases have
-- happened in this dev DB, per financial_metrics/analytics, but never
-- produced an operational_outcomes row) — every real call has been failing
-- on an invalid-enum-value error since day one, caught and only
-- console.error-logged by recordOutcome()'s own never-throw contract, same
-- silent-failure class as several other bugs found this session
-- (settlement_states, liquidity_metrics, financial_metrics all had the same
-- "code assumes a DB shape that was never actually applied" root cause).

ALTER TYPE operation_type_enum ADD VALUE IF NOT EXISTS 'data';
