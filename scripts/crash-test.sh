#!/usr/bin/env bash
set -Eeuo pipefail

root_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root_dir"
compose=(docker compose -f docker-compose.yml -f docker-compose.dev.yml)
db_container="$("${compose[@]}" ps -q db)"
if [[ -z "$db_container" ]]; then
  echo "The dev PostgreSQL container is not running. Start it with npm run stack:up." >&2
  exit 1
fi

db_name="$("${compose[@]}" exec -T db printenv DB_NAME)"
ack_file="$(mktemp)"
writer_pid=""
cleanup() {
  if [[ -n "$writer_pid" ]] && kill -0 "$writer_pid" 2>/dev/null; then
    kill "$writer_pid" 2>/dev/null || true
    wait "$writer_pid" 2>/dev/null || true
  fi
  rm -f "$ack_file"
}
trap cleanup EXIT

start_id="$("${compose[@]}" exec -T db psql -X -qAt -U app_rw -d "$db_name" \
  -c 'SELECT COALESCE(MAX("id"), 0) FROM "AcidCrashRecord"')"

writer() {
  local sequence=1
  while (( sequence <= 60 )); do
    local sql output
    sql="
      SELECT gen_random_uuid() AS transaction_id \\gset
      BEGIN;
      INSERT INTO \"AcidCrashRecord\" (\"transactionId\", \"part\")
      VALUES (:'transaction_id', 'a');
      INSERT INTO \"AcidCrashRecord\" (\"transactionId\", \"part\")
      VALUES (:'transaction_id', 'b');
      SELECT \"id\" FROM \"AcidCrashRecord\"
      WHERE \"transactionId\" = :'transaction_id' ORDER BY \"part\";
      COMMIT;
    "
    while true; do
      if output="$(printf '%s\n' "$sql" | "${compose[@]}" exec -T db psql \
        -X -qAt -U app_rw -d "$db_name" -v ON_ERROR_STOP=1 2>/dev/null)"; then
        mapfile -t ids <<<"$output"
        if (( ${#ids[@]} != 2 )); then
          echo "Expected two acknowledged ids for transaction $sequence." >&2
          return 1
        fi
        printf '%s\n' "${ids[@]}" >>"$ack_file"
        break
      fi
      sleep 0.2
    done
    ((sequence += 1))
    sleep 0.02
  done
}

writer &
writer_pid=$!

for _ in {1..300}; do
  if (( $(wc -l <"$ack_file") >= 20 )); then
    break
  fi
  if ! kill -0 "$writer_pid" 2>/dev/null; then
    wait "$writer_pid"
    echo "The writer exited before the crash was triggered." >&2
    exit 1
  fi
  sleep 0.1
done
if (( $(wc -l <"$ack_file") < 20 )); then
  echo "Timed out waiting for acknowledged writer transactions." >&2
  exit 1
fi

kill_started="$(date +%s%3N)"
docker kill --signal KILL "$db_container" >/dev/null
"${compose[@]}" start db >/dev/null
for _ in {1..180}; do
  if docker exec "$db_container" pg_isready -U app_rw -d "$db_name" >/dev/null 2>&1; then
    health="$(docker inspect --format '{{.State.Health.Status}}' "$db_container" 2>/dev/null || true)"
    if [[ "$health" == "healthy" ]]; then
      break
    fi
  fi
  sleep 1
done
if [[ "${health:-}" != "healthy" ]]; then
  echo "PostgreSQL did not become healthy after the forced crash." >&2
  exit 1
fi
recovery_ms=$(( $(date +%s%3N) - kill_started ))

wait "$writer_pid"
ack_count="$(wc -l <"$ack_file" | tr -d ' ')"
ack_ids="$(paste -sd, "$ack_file")"
found_count="$("${compose[@]}" exec -T db psql -X -qAt -U app_rw -d "$db_name" \
  -c "SELECT COUNT(*) FROM \"AcidCrashRecord\" WHERE \"id\" IN ($ack_ids)")"
if [[ "$found_count" != "$ack_count" ]]; then
  echo "Acknowledged rows missing after recovery: expected $ack_count, found $found_count." >&2
  exit 1
fi

partial_transactions="$("${compose[@]}" exec -T db psql -X -qAt -U app_rw -d "$db_name" \
  -c "SELECT COUNT(*) FROM (SELECT \"transactionId\" FROM \"AcidCrashRecord\" WHERE \"id\" > $start_id GROUP BY \"transactionId\" HAVING COUNT(*) <> 2) incomplete")"
if [[ "$partial_transactions" != "0" ]]; then
  echo "Found $partial_transactions partially committed multi-row transactions." >&2
  exit 1
fi

echo "Crash recovery verified: $ack_count acknowledged row ids persisted."
echo "No multi-row transaction was partially committed."
echo "PostgreSQL recovery time: ${recovery_ms}ms."
