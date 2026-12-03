#!/bin/sh
set -eu

: "${SHADOW_DATABASE_URL:?SHADOW_DATABASE_URL must be set}"
migration_name=${1:-setup-check}
if [ "$#" -gt 0 ]; then
  shift
fi
exec npx prisma migrate dev --schema=prisma/schema.dev.prisma --name "$migration_name" --skip-generate "$@"
