#!/bin/bash
# Restoration rehearsal of an encrypted logical backup into a DISPOSABLE LOCAL PostgreSQL 17 cluster, then fingerprint comparison with the source.
# Refuses any non-local target. Never points the application or a scheduler at the restored copy.
# Usage: restore_rehearsal.sh <backup.dump.gpg> <source.fingerprint.txt>
# Env: GPG_PASSPHRASE_FILE (outside the repository); LOCAL_PGHOST (default 127.0.0.1), LOCAL_PGPORT (5432), LOCAL_PGUSER (postgres); PGPASSFILE if the local cluster needs a password.
set -euo pipefail
BK="${1:?backup .gpg file}"; SRC_FP="${2:?source fingerprint file}"; : "${GPG_PASSPHRASE_FILE:?set GPG_PASSPHRASE_FILE}"
H="${LOCAL_PGHOST:-127.0.0.1}"; PORT="${LOCAL_PGPORT:-5432}"; U="${LOCAL_PGUSER:-postgres}"
case "$H" in 127.0.0.1|localhost) ;; *) echo "refusing: restore target must be local (got $H)"; exit 2;; esac
EXPECT="$(cat "${BK%.gpg}.gpg.sha256" 2>/dev/null || cat "${BK}.sha256")"; [ "$(sha256sum "$BK" | cut -d' ' -f1)" = "$EXPECT" ] || { echo "encrypted backup checksum MISMATCH"; exit 3; }
TMP="$(mktemp -d)"; trap 'shred -u "$TMP"/*.dump 2>/dev/null; rm -rf "$TMP"' EXIT
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$GPG_PASSPHRASE_FILE" -d -o "$TMP/r.dump" "$BK"
DB="restore_rehearsal_$(date +%Y%m%d%H%M%S)"
psql -h "$H" -p "$PORT" -U "$U" -d postgres -v ON_ERROR_STOP=1 -c "create database $DB"
# Plain pg_restore. NEVER --disable-triggers (it turns the protection triggers from ALWAYS to ORIGIN). Supabase-managed roles may be missing locally:
# create them first (anon, authenticated, service_role, authenticator, supabase_admin ...) or accept the role-not-found warnings and review them.
pg_restore -h "$H" -p "$PORT" -U "$U" -d "$DB" "$TMP/r.dump" 2> "$TMP/restore.err" || true
echo "restore warnings/errors: $(grep -c . "$TMP/restore.err" || true) lines (review $TMP/restore.err before it is deleted):"; head -20 "$TMP/restore.err" || true
psql -h "$H" -p "$PORT" -U "$U" -d "$DB" -At -f "$(dirname "$0")/backup_fingerprint.sql" > "$TMP/restored.fingerprint.txt"
if diff "$SRC_FP" "$TMP/restored.fingerprint.txt" > "$TMP/fp.diff"; then echo "FINGERPRINT IDENTICAL: money, ledger chain heads, transactions, group savings, evidence, triggers (modes), functions, RLS, privileges all match the source."
else echo "FINGERPRINT DIFFERS (restoration NOT verified):"; cat "$TMP/fp.diff"; exit 4; fi
echo "Now run supabase/proposed/stage1_protection_verification.sql on $DB (every line must PASS) and record the results in docs/BACKUP_AND_RECOVERY_RUNBOOK.md section 8.5. Drop the database when finished: drop database $DB;"
