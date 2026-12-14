#!/bin/bash
# Repetitions on the fresh disposable database opfund_verify_d ONLY (via run_live_opfund_d.sh).
LOG=~/chiuba-tools/runs/closure8
free(){ powershell -NoProfile -Command "[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)" | tr -d '\r'; }
cd /c/Users/DELL/chiuba/backend
for i in 1 2 3 4 5; do
  f=$(free); if [ "$f" -lt 1000 ]; then echo "rep$i SKIPPED_LOW_MEMORY ${f}MB"; continue; fi
  timeout 600 bash /c/Users/DELL/chiuba-tools/s1live/run_live_opfund_d.sh --maxWorkers=1 tests/security/operating-funding-governance.live.test.ts -t "ORDERING" > $LOG/opfund_D_ordering_rep$i.log 2>&1
  echo "rep$i exit=$? free_start=${f}MB: $(grep -E 'Tests ' $LOG/opfund_D_ordering_rep$i.log | tr -s ' ')"
done
f=$(free); if [ "$f" -ge 1000 ]; then
  timeout 900 bash /c/Users/DELL/chiuba-tools/s1live/run_live_opfund_d.sh --maxWorkers=1 tests/security/operating-funding-governance.live.test.ts > $LOG/opfund_D_full_lifecycle.log 2>&1
  echo "full lifecycle on D exit=$? free_start=${f}MB: $(grep -E 'Tests ' $LOG/opfund_D_full_lifecycle.log | tr -s ' ')"
else echo "full lifecycle SKIPPED_LOW_MEMORY ${f}MB"; fi
