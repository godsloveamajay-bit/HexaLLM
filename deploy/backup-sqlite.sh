#!/usr/bin/env bash
# Nightly SQLite backup for the NATIVE (systemd) deployment.
#
# The live stack stores its data in backend/hexallm.db (WAL mode), not in the
# Postgres container described by docker-compose.yml, so deploy/backup.sh does
# not apply here: it runs pg_dump inside a container.
#
#   deploy/backup-sqlite.sh          # take a snapshot now
#
# Connection.backup() is used instead of cp: it produces a consistent copy even
# while the backend is writing, and it works with WAL without dropping the -wal
# file. Every snapshot is verified with quick_check before it is kept.
#
# Overridable: REPO_DIR, DB_PATH, BACKUP_DIR, KEEP_DAYS, OFFSITE_DIR
set -euo pipefail

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/hexallm}"
KEEP_DAYS="${KEEP_DAYS:-14}"

# Resolve the database from backend/.env so the script and the app cannot drift.
DB_PATH="${DB_PATH:-}"
if [ -z "$DB_PATH" ] && [ -f "$REPO_DIR/backend/.env" ]; then
  # SQLAlchemy writes absolute SQLite paths as sqlite:////abs/path; collapse
  # the leading slashes back to a single one.
  DB_PATH="$(sed -nE 's#^DATABASE_URL=sqlite:///?(.*)$#\1#p' "$REPO_DIR/backend/.env" | head -1)"
  [ -n "$DB_PATH" ] && DB_PATH="/${DB_PATH#/}"
fi
DB_PATH="${DB_PATH:-$REPO_DIR/backend/hexallm.db}"

PY="${PY:-$REPO_DIR/backend/venv/bin/python}"
[ -x "$PY" ] || PY="$(command -v python3)"

[ -f "$DB_PATH" ] || { echo "!! no database at $DB_PATH" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"
TS="$(date +%F-%H%M)"
OUT="$BACKUP_DIR/hexallm-$TS.db.gz"
TMP="$(mktemp "$BACKUP_DIR/.snapshot-XXXXXX.db")"
trap 'rm -f "$TMP"' EXIT

"$PY" - "$DB_PATH" "$TMP" <<'PY'
import sqlite3
import sys

src, dst = sys.argv[1], sys.argv[2]
source = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
copy = sqlite3.connect(dst)
try:
    source.backup(copy)
    check = copy.execute("pragma quick_check").fetchone()[0]
finally:
    copy.close()
    source.close()
if check != "ok":
    sys.exit(f"snapshot failed quick_check: {check}")
PY

gzip -c "$TMP" > "$OUT"
find "$BACKUP_DIR" -name 'hexallm-*.db.gz' -mtime +"$KEEP_DAYS" -delete

echo ">> snapshot: $OUT ($(du -h "$OUT" | cut -f1)) from $DB_PATH"

if [ -n "${OFFSITE_DIR:-}" ]; then
  mkdir -p "$OFFSITE_DIR"
  cp -p "$OUT" "$OFFSITE_DIR/"
  echo ">> offsite copy: $OFFSITE_DIR/$(basename "$OUT")"
fi
