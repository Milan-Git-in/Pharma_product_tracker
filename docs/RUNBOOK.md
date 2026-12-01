# Stack runbook

## Development

- Start: `npm run stack:up`
- Follow logs: `npm run stack:logs`
- Stop without deleting data: `npm run stack:down`
- Destructively reset the development volume: `npm run stack:reset`
- Readiness endpoint: `http://localhost:3000/api/health/ready`

## Production

Run `./install.sh` for first deployment or update, then inspect with `docker compose -f docker-compose.yml ps` and `docker compose -f docker-compose.yml logs -f db migrate app`. PostgreSQL storage is `/srv/pgdata`; back it up using a PostgreSQL-consistent backup procedure before maintenance. Never run the dev reset command against production.

The app has no production host port mapping. Configure the client's TLS reverse proxy separately. Rotate `.env` credentials deliberately and update the database roles and service environment together.
