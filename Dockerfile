# syntax=docker/dockerfile:1.29

# OpenBudget container image.
#
# Runtime contract:
# - Base image: oven/bun at the Bun version pinned in package.json (`packageManager`).
# - Runs as the image's non-root `bun` user, UID/GID 1000:1000.
# - One data volume at /data (OPENBUDGET_DATA_DIR=/data) holding sqlite.db.
#   - Named Docker volumes inherit 1000:1000 (0750) from the image on first mount.
#   - Bind mounts must be created and chowned to 1000:1000 before startup.
#   - Nothing is chowned or moved at runtime: an unwritable /data, or a database left at
#     the pre-0.3 path /app/apps/web/data, refuses startup with the commands to fix it.
# - Secrets are read-only files named by OPENBUDGET_*_FILE variables (see deploy/compose.yaml).
# - Startup: scripts/start.ts validates the configuration fail-closed, then loads the built
#   Nitro server, which runs database migrations before it serves.

FROM oven/bun:1.5.0-slim AS base
WORKDIR /app

# Stage 1: install dependencies and build the Nitro server bundle.
FROM base AS builder
COPY package.json bun.lock turbo.json ./
COPY apps/web/package.json apps/web/
COPY apps/docs/package.json apps/docs/
COPY apps/mobile/package.json apps/mobile/
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/web/ apps/web/
RUN bun run build --filter=web

# Stage 2: the runtime image. The server bundle is self-contained; startup also needs the
# configuration module it validates with and the migrations.
FROM oven/bun:1.5.0-slim AS runner

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    OPENBUDGET_DATA_DIR=/data

RUN install -d -o 1000 -g 1000 -m 0750 /data

# Application files stay owned by root, read-only to UID 1000.
WORKDIR /app/apps/web
COPY --from=builder /app/apps/web/package.json ./package.json
COPY --from=builder /app/apps/web/.output ./.output
COPY --from=builder /app/apps/web/drizzle ./drizzle
COPY --from=builder /app/apps/web/scripts/start.ts ./scripts/start.ts
COPY --from=builder /app/apps/web/src/server/config.ts ./src/server/config.ts
COPY --from=builder /app/apps/web/src/lib/crypto/vault-key.ts ./src/lib/crypto/vault-key.ts
COPY --from=builder /app/apps/web/src/lib/net/https-base-url.ts ./src/lib/net/https-base-url.ts

VOLUME ["/data"]
EXPOSE 3000

USER 1000:1000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["bun", "-e", "const port = process.env.NITRO_PORT ?? process.env.PORT ?? '3000'; const res = await fetch(`http://127.0.0.1:${port}/health/ready`); if (!res.ok) process.exit(1);"]

CMD ["bun", "scripts/start.ts"]
