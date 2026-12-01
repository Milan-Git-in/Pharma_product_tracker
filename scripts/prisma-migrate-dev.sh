#!/bin/sh
set -eu

: "${SHADOW_DATABASE_URL:?SHADOW_DATABASE_URL must be set}"
exec npx prisma migrate dev --schema=prisma/schema.dev.prisma --name setup-check --skip-generate "$@"
