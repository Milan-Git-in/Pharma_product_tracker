# Database durability and migration boundary

The PostgreSQL config keeps `fsync`, `synchronous_commit`, and `full_page_writes` enabled and initializes data checksums. Runtime connects as non-owner `app_rw`; only the one-shot `migrate` service uses `app_owner`. Runtime table and sequence privileges come from owner-specific default privileges, and the setup migration explicitly revokes access to `_prisma_migrations`.

This is infrastructure setup, not business-schema or transaction implementation. Future multi-statement writes must use a single transaction and database constraints; operation-specific atomicity and retry behavior need to be designed with each feature.
