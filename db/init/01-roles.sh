#!/usr/bin/env bash
set -Eeuo pipefail

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=ON_ERROR_STOP=1 <<'SQL'
\getenv db_name DB_NAME
\getenv app_owner_password APP_OWNER_PASSWORD
\getenv app_rw_password APP_RW_PASSWORD

CREATE ROLE app_owner
  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  PASSWORD :'app_owner_password';
CREATE ROLE app_rw
  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  PASSWORD :'app_rw_password';

ALTER ROLE app_owner SET statement_timeout = '0';
ALTER ROLE app_owner SET lock_timeout = '10s';
ALTER ROLE app_rw SET statement_timeout = '15s';
ALTER ROLE app_rw SET lock_timeout = '5s';
ALTER ROLE app_rw SET idle_in_transaction_session_timeout = '30s';

ALTER DATABASE :"db_name" OWNER TO app_owner;
\connect :db_name

REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO app_owner, app_rw;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SQL
