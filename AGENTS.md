PROJECT
Next.js (API routes) + Prisma + PostgreSQL, self-hosted by a client on Linux via Docker Compose. I develop on Windows (Docker Desktop). ~4,000 named users read/update/delete concurrently; relational CRUD; 20-30+ years of history; banking-grade correctness: an interrupted operation must leave no partial effect.

PLANNING INPUTS (assumptions: if one blocks a decision, ask me; never silently invent a replacement)

- Peak: 40% of users active (1,600), one request per ~20 s each = ~80 req/s; burst 4x = ~320 req/s; DESIGN TARGET 2x burst = ~640 req/s; STORM TEST 1,500 req/s for 60 s.
- ~3 DB queries per request; mix 70% read / 25% update / 5% create+delete; per-query latency UNKNOWN (measure it).
- Largest tables: rows/year, row size, retention: TBD (ask before any partitioning or storage decision).
- Target server: 16 cores / 64 GB / NVMe / Linux. Dev: my Windows laptop (ask for specs).
- RPO/RTO: TBD (working assumption RPO <= 1 min, RTO <= 1 h).

CORRECTNESS (never traded for speed)

1. fsync, synchronous_commit, full_page_writes stay ON. No UNLOGGED tables for real data. Never disable constraints/triggers for speed.
2. A multi-statement write is ONE transaction. No network calls, file I/O or user waits inside one. Transaction bodies must be safe to re-run (they get retried).
3. Every externally triggered write carries a unique idempotency key enforced by a UNIQUE constraint.
4. Integrity lives in the database: PK, FK (ON DELETE RESTRICT by default), UNIQUE, NOT NULL, CHECK. App-side checks are extra, never a substitute.
5. Money/quantities: NUMERIC or integer minor units, never float. Timestamps: timestamptz in UTC.
6. Isolation: READ COMMITTED + atomic UPDATEs or SELECT ... FOR UPDATE in a consistent row order by default; REPEATABLE READ for consistent read-only reports; SERIALIZABLE only for specific multi-row invariants, always through the retry helper; version column (optimistic locking) for user-edited rows.
7. Roles: the bootstrap superuser is never used by the app. app_owner (non-superuser) runs migrations only. app_rw (non-superuser, DML only) is the runtime role.
8. Behind PgBouncer transaction pooling there is NO session state: no plain SET, session-level advisory locks, LISTEN/NOTIFY, or WITH HOLD cursors. Use SET LOCAL, pg_advisory_xact_lock, role-level defaults.
9. Migrations: `prisma migrate deploy` only inside containers; expand -> migrate data -> contract so old and new app versions can overlap; big-table indexes with CREATE INDEX CONCURRENTLY (one statement per migration file, verified on our Prisma version); DDL under lock_timeout; anything destructive needs my explicit approval.

PERFORMANCE (for all feature work I ask for later)

- Keyset pagination, never OFFSET on big tables; select explicit columns; no N+1; bounded result sizes; history APIs require a date range.
- Index FKs and hot WHERE/JOIN/ORDER BY columns, each justified by a query in docs/QUERIES.md (indexes cost write speed and WAL). EXPLAIN (ANALYZE, BUFFERS) before finishing any query on a table > 1M rows. No LIKE '%x%' without trigram/FTS.
- One PrismaClient per process. Short transactions. Bulk work via createMany/updateMany/set-based SQL.

SECURITY / OPS

- No secrets in git or images; .env chmod 600. Non-root containers, no-new-privileges. Only the reverse proxy publishes host ports; DB, PgBouncer, Redis are internal (dev may publish the DB on 127.0.0.1 only).
- Pin every image and tool version; never `latest`. Rotate container logs.

HOW TO WORK

- Detect real versions (Next.js, Prisma, Node) and read the docs for them; never guess APIs.
- Never claim something works without running the check and showing the output. Label every measurement with where it ran (dev laptop vs target server). Never present assumptions as measurements; never invent numbers.
- Record each non-trivial choice in docs/DECISIONS.md (choice, alternatives, trade-off, what would change it). Maintain docs/CAPACITY.md, docs/ACID.md, docs/RUNBOOK.md, docs/QUERIES.md.
- Mine to decide, so stop and ask: business rules, retention, RPO/RTO, auth/session strategy, anything destructive. Everything else: decide, document, continue.
- Don't touch existing UI, business logic, or browser-memory data code unless I ask.
