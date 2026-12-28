#!/bin/sh
# One backup: database and files, locked with BACKUP_PASSPHRASE. "daily" keeps running and makes one every night at 02:30.
set -eu
OUT=${BACKUP_DIR:-/backups}
FILES=${STORAGE_DIR:-/data/storage}
lock() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE; }

once() {
  umask 077
  mkdir -p "$OUT"
  now=$(date +%Y%m%d-%H%M)
  tmp="$OUT/.$now"
  rm -rf "$OUT"/.[0-9]*
  # Written to the side first: a file with its real name is always complete
  pg_dump -Fc --no-owner > "$tmp.dump"
  pg_restore -l "$tmp.dump" > /dev/null
  lock < "$tmp.dump" > "$tmp.db.enc"
  rm "$tmp.dump"
  tar -C "$FILES" -czf - . > "$tmp.tgz"
  lock < "$tmp.tgz" > "$tmp.files.enc"
  rm "$tmp.tgz"
  mv "$tmp.db.enc" "$OUT/$now.db.enc"
  mv "$tmp.files.enc" "$OUT/$now.files.enc"
  if [ -n "${BACKUP_REMOTE:-}" ]; then
    rclone copy "$OUT" "$BACKUP_REMOTE" --include '*.enc' --max-age 48h
    rclone delete "$BACKUP_REMOTE" --include '*.enc' --min-age "${BACKUP_KEEP_DAYS:-14}d"
  fi
  # Old ones go only after a new one exists
  find "$OUT" -name '*.enc' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  echo "backup $now ok: $(du -h "$OUT/$now.db.enc" | cut -f1) database, $(du -h "$OUT/$now.files.enc" | cut -f1) files"
}

if [ "${1:-once}" = daily ]; then
  while :; do
    # Seconds until the next 02:30
    s=$(( 9000 - ($(date +%s) + 19800) % 86400 ))
    [ "$s" -gt 0 ] || s=$((s + 86400))
    sleep "$s"
    (once) || echo "BACKUP FAILED $(date)" >&2
  done
else
  once
fi
