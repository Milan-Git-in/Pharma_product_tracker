#!/bin/sh
set -eu

batch_size=5000
total_deleted=0

while :; do
  deleted=$(docker compose exec -T db sh -lc \
    'PGPASSWORD="$APP_RW_PASSWORD" psql -X -A -t -h 127.0.0.1 -U app_rw -d "$DB_NAME" -v ON_ERROR_STOP=1' \
    < db/maintenance/prune-idempotency.sql)

  case "$deleted" in
    ''|*[!0-9]*)
      printf 'Unexpected cleanup result: %s\n' "$deleted" >&2
      exit 1
      ;;
  esac

  total_deleted=$((total_deleted + deleted))
  [ "$deleted" -lt "$batch_size" ] && break
done

printf 'Deleted %s expired idempotency records.\n' "$total_deleted"
