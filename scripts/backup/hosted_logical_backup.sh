#!/bin/bash
# Independent encrypted LOGICAL backup of a hosted CHiUBA database (Chiuba-dev today; the production project later, with its own approval).
# NOT RUN YET: it needs the database password, which is never typed into chat or stored in the repository.
#
# Secrets (set up by the operator, never by this script and never on a command line):
#   PGPASSFILE            path to a pgpass file OUTSIDE the repository (Windows: %APPDATA%\postgresql\pgpass.conf), mode 600 on Unix, containing ONE line:
#                         <host>:5432:postgres:<user>:<database password>      (copy the password from Supabase Dashboard > Project Settings > Database)
#   GPG_PASSPHRASE_FILE   path to a file OUTSIDE the repository holding the backup passphrase (also kept in the team password manager, with a named custodian)
# Settings:
#   CHIUBA_DB_HOST        e.g. aws-0-eu-west-1.pooler.supabase.com (session pooler, IPv4) or db.<ref>.supabase.co (direct)
#   CHIUBA_DB_USER        e.g. postgres.pjvspgmciblnmmulkena (pooler) or postgres (direct)
#   CHIUBA_PROJECT_REF    must be pjvspgmciblnmmulkena (Chiuba-dev) unless CHIUBA_ALLOW_OTHER_PROJECT=1 is set deliberately
#   OUT_DIR               where the encrypted file and manifest go (default ./backup-out); keep a SECOND copy off this machine
# Needs PostgreSQL 17 client tools (pg_dump) and gpg on PATH.
set -euo pipefail
: "${CHIUBA_DB_HOST:?set CHIUBA_DB_HOST}"; : "${CHIUBA_DB_USER:?set CHIUBA_DB_USER}"; : "${PGPASSFILE:?set PGPASSFILE (see header)}"; : "${GPG_PASSPHRASE_FILE:?set GPG_PASSPHRASE_FILE}"
REF="${CHIUBA_PROJECT_REF:-}"
[ "$REF" = "pjvspgmciblnmmulkena" ] || [ "${CHIUBA_ALLOW_OTHER_PROJECT:-0}" = "1" ] || { echo "refusing: CHIUBA_PROJECT_REF must be pjvspgmciblnmmulkena (Chiuba-dev)"; exit 2; }
[ -z "${PGPASSWORD:-}" ] || { echo "refusing: do not use PGPASSWORD; use PGPASSFILE"; exit 2; }
[ -f "$PGPASSFILE" ] && [ -f "$GPG_PASSPHRASE_FILE" ] || { echo "missing PGPASSFILE or GPG_PASSPHRASE_FILE"; exit 2; }
case "$PGPASSFILE$GPG_PASSPHRASE_FILE" in *chiuba/*) echo "refusing: secret files must live outside the repository"; exit 2;; esac
OUT_DIR="${OUT_DIR:-./backup-out}"; mkdir -p "$OUT_DIR"; STAMP="$(date -u +%Y%m%dT%H%M%SZ)"; BASE="$OUT_DIR/chiuba-$REF-$STAMP"
export PGSSLMODE=require PGCONNECT_TIMEOUT=20
# 1. What the source looks like at this moment (compare with the restored copy later).
psql -h "$CHIUBA_DB_HOST" -p 5432 -U "$CHIUBA_DB_USER" -d postgres -At -f "$(dirname "$0")/backup_fingerprint.sql" > "$BASE.fingerprint.txt"
# 2. Complete custom-format dump: schema, data, ownership and grants (no --no-owner / --no-privileges), including the auth and storage schemas.
pg_dump -h "$CHIUBA_DB_HOST" -p 5432 -U "$CHIUBA_DB_USER" -d postgres -Fc -Z 6 --quote-all-identifiers -f "$BASE.dump"
# 3. Integrity, then encrypt BEFORE it leaves this machine; remove the plain dump.
pg_restore -l "$BASE.dump" > "$BASE.toc.txt"
sha256sum "$BASE.dump" | cut -d' ' -f1 > "$BASE.dump.sha256"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$GPG_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 -o "$BASE.dump.gpg" "$BASE.dump"
sha256sum "$BASE.dump.gpg" | cut -d' ' -f1 > "$BASE.dump.gpg.sha256"
shred -u "$BASE.dump" 2>/dev/null || rm -f "$BASE.dump"
echo "backup written: $BASE.dump.gpg (sha256 in $BASE.dump.gpg.sha256), fingerprint $BASE.fingerprint.txt, table of contents $BASE.toc.txt"
echo "NEXT: copy these files to a second location away from this machine and away from Supabase, then run restore_rehearsal.sh on the .gpg file."
