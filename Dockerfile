FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

FROM base AS dependencies
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS builder
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public
ENV MIGRATE_DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public
COPY . .
RUN npx prisma generate
RUN mkdir -p public
RUN npm run build

FROM dependencies AS test
ENV MIGRATE_DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public
COPY . .
RUN npx prisma generate
CMD ["npm", "run", "test:acid:container"]

FROM base AS migrate
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npx prisma generate --schema=prisma/schema.dev.prisma
COPY --chmod=755 scripts/prisma-migrate-dev.sh ./scripts/prisma-migrate-dev.sh
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=dependencies --chown=node:node /app/node_modules/argon2/prebuilds ./node_modules/argon2/prebuilds
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
