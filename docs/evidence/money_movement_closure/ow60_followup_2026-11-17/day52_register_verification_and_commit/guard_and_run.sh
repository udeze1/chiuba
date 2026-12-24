#!/bin/bash
# DAY 52: run each READ ONLY script against the linked Chiuba-dev project, after a mechanical safety guard. One CLI command only: supabase db query --linked -f <script>.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; D=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day52_register_verification_and_commit
[ "$(cat supabase/.temp/project-ref)" = "pjvspgmciblnmmulkena" ] || { echo "STOP: linked ref mismatch"; exit 2; }
for q in "$@"; do f=$D/$q.sql
  body=$(grep -v '^[[:space:]]*--' $f | sed "s/'[^']*'//g")
  first=$(echo "$body" | grep -v '^[[:space:]]*$' | head -1 | tr -d '[:space:]'); last=$(echo "$body" | grep -v '^[[:space:]]*$' | tail -1 | tr -d '[:space:]')
  semis=$(echo "$body" | tr -cd ';' | wc -c)
  bad=$(echo "$body" | grep -ciwE 'insert|update|delete|truncate|create|alter|drop|grant|revoke|copy|call|perform|set|do|vacuum|lock|comment|execute|listen|notify|reset|refresh|merge|import|security')
  echo "guard $q: first=$first last=$last semicolons=$semis forbidden_words=$bad"
  [ "$first" = "BEGINREADONLY;" ] && [ "$last" = "ROLLBACK;" ] && [ "$semis" = "3" ] && [ "$bad" = "0" ] || { echo "GUARD FAILED for $q: not run"; continue; }
  echo "$(date -Iseconds) supabase db query --linked -f $f" >> $D/cli_commands_log.txt
  supabase db query --linked -f $f > $D/${q}_RESULT.json 2> $D/${q}_stderr.txt; echo "  exit=$? bytes=$(wc -c < $D/${q}_RESULT.json)"
done
