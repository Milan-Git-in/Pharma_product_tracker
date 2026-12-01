#!/usr/bin/env bash
set -Eeuo pipefail

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 <<'SQL'
\getenv shadow_db_name SHADOW_DB_NAME
CREATE DATABASE :"shadow_db_name" OWNER app_owner;
SQL
