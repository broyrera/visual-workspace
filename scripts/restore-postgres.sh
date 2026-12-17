#!/usr/bin/env bash
set -euo pipefail

# Restore a PostgreSQL custom-format backup into a target database.
# Usage:
#   DATABASE_URL=postgres://user:pass@127.0.0.1:5432/target_db ./scripts/restore-postgres.sh path/to/backup.dump
#   COMPOSE_FILE=compose.production.yaml ./scripts/restore-postgres.sh path/to/backup.dump

DUMP_FILE="${1:-}"
if [[ -z "$DUMP_FILE" ]] || [[ ! -f "$DUMP_FILE" ]]; then
  echo "Usage: $0 <backup.dump>" >&2
  exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-compose.production.yaml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-visual_workspace}"
POSTGRES_DB="${POSTGRES_DB:-visual_workspace}"

if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --dbname="$DATABASE_URL" "$DUMP_FILE"
else
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" \
    pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$DUMP_FILE"
fi

echo "Restore completed from: $DUMP_FILE"
