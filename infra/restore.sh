#!/bin/sh
# Puts a backup back:  restore.sh 20261222-0230 [target database]
# Give the name of an empty database to try a backup out without touching the real one.
set -eu
OUT=${BACKUP_DIR:-/backups}
at=${1:?which backup? $(ls "$OUT" 2>/dev/null | sed -n 's/\.db\.enc$//p' | tail -5 | tr '\n' ' ')}
db=${2:-$PGDATABASE}
open() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
open < "$OUT/$at.db.enc" > "$tmp/db"
psql -qAt -d "$db" -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hs_app') THEN CREATE ROLE hs_app LOGIN; END IF; END \$\$"
pg_restore --clean --if-exists --no-owner --exit-on-error --single-transaction -d "$db" "$tmp/db"
echo "database $db is back as of $at"
if [ -n "${RESTORE_FILES_TO:-}" ]; then
  open < "$OUT/$at.files.enc" > "$tmp/files"
  mkdir -p "$RESTORE_FILES_TO"
  tar -C "$RESTORE_FILES_TO" -xzf "$tmp/files"
  echo "files are in $RESTORE_FILES_TO"
fi
