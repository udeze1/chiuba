#!/bin/bash
# Sequential, memory-guarded regression batch against the corrected UPGRADE database opfund_verify_u ONLY (stack 54394/54395). One file at a time.
OUT=/c/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad/ev/U_regression_summary.txt
: > "$OUT"
cd ~/chiuba-tools
i=0
for f in \
  tests/security/financial-integrity-boundary.live.test.ts \
  tests/transactions/money-flows-http.live.test.ts \
  tests/systemIntegration/ledger-remediation-e2e.test.ts \
  tests/systemIntegration/nonnegative-balance-constraint.test.ts \
  tests/treasury/float-account-types.test.ts \
  tests/groupSavings/ownership-attribution.test.ts \
  tests/groupSavings/emergency-fund-debt.test.ts \
  tests/groupSavings/full-lifecycle-simulation.test.ts \
  tests/groupSavings/rotation-renewal.live.test.ts \
  tests/groupSavings/admin-dissolve-refund.live.test.ts \
  tests/groupSavings/money-outcome.live.test.ts \
  tests/decisionSnapshots/decision-paths.live.test.ts \
  tests/audit/audit-evidence.live.test.ts \
  tests/security/transaction-status-guard.live.test.ts \
  tests/security/ledger-movement-key.live.test.ts \
  tests/security/function-permission-matrix.live.test.ts \
  tests/utilities/airtime-data-journey.test.ts \
  tests/transactions/withdrawal-controls.live.test.ts \
  tests/security/operating-funding-identity.live.test.ts \
  tests/security/operating-account-controls.live.test.ts ; do
  i=$((i+1)); label=$(printf "regU_%02d" $i)
  { echo "### $f"; RUN_TIMEOUT=1500 ./run_one_live.sh /c/Users/DELL/chiuba-tools/s1live/run_live_opfund_u.sh "$label" "$f"; echo; } >> "$OUT" 2>&1
done
echo "BATCH COMPLETE $(date -Iseconds)" >> "$OUT"
