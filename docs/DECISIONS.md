# Setup decisions

| Choice | Alternatives | Trade-off | Revisit when |
| --- | --- | --- | --- |
| PostgreSQL `18.7-trixie`, pinned by patch tag | Floating `18`, Debian bookworm | Keeps the dev/server major and Debian stable base aligned; patch updates are deliberate | A newer PostgreSQL 18 patch is qualified |
| Prisma `6.19.3` with URL datasource and a `pg`-style URL pool | Prisma 7 adapter configuration | Uses the stable URL-based Prisma 6 path; `connection_limit` is explicit per Node process | Prisma 7 migration is planned and tested |
| `app_owner` runs migrations; `app_rw` is runtime DML-only | Shared migration/runtime login | A role boundary prevents the app process from applying DDL | Additional service accounts or schemas are introduced |
| Production data uses `/srv/pgdata`; development uses a named Compose volume | Same volume layout on both OSes | Linux production storage path is explicit while Windows Docker Desktop manages its dev volume | The production storage device/mount layout is finalized |
| Development database is named `pharma`; its HBA rules are explicit | Dynamic HBA generation | Prevents widening database access accidentally; changing the database name requires changing the matching HBA entries | A configurable database name is required |

The database tuning in `db/postgresql.conf` is the supplied 16-core/64-GB target, not a measured recommendation for another server. Development uses a separate reduced-memory config.
