#!/usr/bin/env bash
set -euo pipefail

# Automated PostgreSQL custom-format backup with restricted permissions (0600) and retention.
# Usage:
#   BACKUP_DIR=/var/backups/visual-workspace BACKUP_RETENTION_DAYS=14 ./scripts/backup-postgres.sh
#   DATABASE_URL=postgres://... ./scripts/backup-postgres.sh --pre-upgrade

umask 077

BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.production.yaml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-visual_workspace}"
POSTGRES_DB="${POSTGRES_DB:-visual_workspace}"
TAG="scheduled"

if [[ "${1:-}" == "--pre-upgrade" ]]; then
  TAG="pre-upgrade"
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/visual-workspace-${TAG}-${TIMESTAMP}.dump"
TMP_FILE="${OUT_FILE}.tmp"

if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_dump --format=custom --no-owner --no-privileges --file="$TMP_FILE" "$DATABASE_URL"
else
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
    pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB" > "$TMP_FILE"
fi

chmod 600 "$TMP_FILE"
mv "$TMP_FILE" "$OUT_FILE"

# Verify archive readability before pruning older backups.
if command -v pg_restore >/dev/null 2>&1; then
  pg_restore --list "$OUT_FILE" >/dev/null
fi

if [[ "$BACKUP_RETENTION_DAYS" =~ ^[0-9]+$ ]] && [[ "$BACKUP_RETENTION_DAYS" -gt 0 ]]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'visual-workspace-scheduled-*.dump' -mtime "+$BACKUP_RETENTION_DAYS" -delete
fi

echo "Backup written: $OUT_FILE"
