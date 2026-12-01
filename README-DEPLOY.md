# Docker deployment

## Linux production server

The production Compose file binds PostgreSQL storage to `/srv/pgdata`. Keep that directory on durable storage and make verified backups before upgrades or restoring a database.

```sh
git clone <repository-url> pharma-product-tracker
cd pharma-product-tracker
./install.sh
docker compose -f docker-compose.yml logs -f db migrate app
```

`install.sh` installs Docker Engine and Compose v2 on Debian/Ubuntu when needed, creates `.env` only if absent, sets its permissions to `600`, creates `/srv/pgdata`, builds the images, applies migrations, and waits for healthy services. It never replaces existing credentials. `update.sh` fast-forwards the checkout and runs the same idempotent install/update flow.

The app and migration services use separate PostgreSQL URLs: the runtime uses `app_rw`; only the one-shot migration service uses `app_owner`. PostgreSQL has no published host port in production. Put the app behind the client's TLS reverse proxy and publish only that proxy. The `.env` values must remain private.

## Windows development

Copy `.env.example` to `.env` only if no real `.env` exists, replace all `CHANGE_ME_*` values with independent random hex secrets, and keep `.env` untracked.

```powershell
npm run stack:up
npm run stack:logs
npm run db:migrate:dev
```

The dev Compose file is passed explicitly; it uses a named data volume, lower-memory PostgreSQL settings, loopback-only ports 5432 and 3000, and a dev-only shadow database. `db:migrate:dev` runs Prisma inside the Compose network with the `app_owner` and shadow URLs. Open `http://localhost:3000/api/health/ready` to check the app and database.

```powershell
npm run stack:down
npm run stack:reset
```

`stack:reset` is destructive and removes the **development** database volume; it is not used by production deployment. Ordinary `stack:down` preserves data. The `SetupCheck` Prisma model and its first migration are temporary setup verification artifacts, not business schema.
