# Stack runbook

## Development

- Start: `npm run stack:up`
- Seed development-only authentication fixtures into an empty directory: `npm run db:seed:auth:dev`
- Follow logs: `npm run stack:logs`
- Stop without deleting data: `npm run stack:down`
- Destructively reset the development volume: `npm run stack:reset`
- Readiness endpoint: `http://localhost:3000/api/health/ready`

The authentication seed creates demo departments, groups, and users using the existing demo password with Argon2id hashes. It is explicitly guarded for development and refuses to run if the database already contains an application user. Never run demo fixtures in production; production administrators must be provisioned through a separate controlled bootstrap process.

## Production

Run `./install.sh` for first deployment or update, then inspect with `docker compose -f docker-compose.yml ps` and `docker compose -f docker-compose.yml logs -f db migrate app`. PostgreSQL storage is `/srv/pgdata`; back it up using a PostgreSQL-consistent backup procedure before maintenance. Never run the dev reset command against production.

The app has no production host port mapping. Configure the client's TLS reverse proxy separately. Rotate `.env` credentials deliberately and update the database roles and service environment together.

Authentication routes require `APP_ORIGIN` to match the public application origin and `AUTH_SESSION_HMAC_KEY` to be a secret 32-byte value encoded as 64 hexadecimal characters. Generate a key with `openssl rand -hex 32`; never commit it. For production, `APP_ORIGIN` must use HTTPS. The Compose defaults keep the existing demo stack startable, but authentication requests fail explicitly until both values are configured. Changing the HMAC key does not invalidate already-issued sessions, but idempotency retries created with the previous key cannot reconstruct their session token. Coordinate key rotation with the authentication idempotency retention procedure.

The development Compose override fixes `APP_ORIGIN` to `http://localhost:3000` and enables `ALLOW_INSECURE_AUTH_COOKIE` for loopback-only local testing. The auth configuration rejects that flag for any non-loopback origin; do not copy it into production configuration.

Product movement, barcode resolution, binder traces, and crate changes use PostgreSQL. Apply schema changes only through the migration container as part of the stack deployment; do not run `prisma migrate dev` against production. Tray phase moves record a reason, stage history, and cold-room boundary events in one transaction. If a move fails, refresh/scan the tray again; a stale version is rejected rather than overwritten.

Cold-room destinations are identified by a location code beginning `CR-`. Tray moves into those rooms require an active Rack assigned to that location and persist its Rack ID separately from Equipment. Other destinations allow Equipment to be omitted; if supplied, it must be active and assigned to the destination. The Rack-reference migration adds nullable columns and does not backfill or rewrite existing Equipment IDs. Its two new indexes use `CREATE INDEX CONCURRENTLY` in separate migration files; if either concurrent index build fails, inspect/remove any invalid index before retrying the migration.

Existing `BND-` tray labels are not rewritten during deployment. An authorized barcode manager can reissue them from the batch's tray-label page with a required reason. This invalidates the old labels. After a successful reissue, download the updated A4 PDF, replace the physical labels, and verify a new `T-` code scans to the intended tray before the product is moved.

The user and group administration screens now require the PostgreSQL-backed session and the corresponding `user.manage` or `group.manage` permission. Their CRUD routes use CSRF and idempotency keys; user and group edits use version checks. New-user and reset-password temporary credentials are displayed after a successful operation. Keep `AUTH_SESSION_HMAC_KEY` stable through the seven-day idempotency replay window so a retried response containing an encrypted temporary credential can be decrypted. The API response, not the database record, is the only place where that temporary password is plaintext.

Once server authentication is enabled for users, an `audit.view` user can verify the hash chain with `GET /api/admin/audit/verify`. A valid chain returns `200`; any missing, modified, reordered, or head-mismatched entry returns `409` with the first detected failure. Run verification off-peak for a large history because it reads the full chain in a consistent `REPEATABLE READ` snapshot.

Idempotency replay lasts seven days. Schedule this cleanup daily from the Linux host:

```sh
sh db/maintenance/prune-idempotency.sh
```

The script connects as `app_rw`, commits each batch separately, and repeats until fewer than 5,000 rows are found. It uses the indexed expiry column and skips rows locked by concurrent requests. Do not retain response replay beyond the configured seven-day window; clients must generate a new idempotency key for later retries.
