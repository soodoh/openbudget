# OpenBudget

OpenBudget is a self-hostable budgeting app: shared budgets, an account register, planning, reports, and optional Bank Sync. It runs as one container with one SQLite data volume.

## Quick start

You need a host with Docker Engine and Docker Compose v2. The [self-hosting guide](docs/self-hosting.md) explains each step, along with sign-in providers, Bank Sync, backups, and upgrading from images before 0.3.

1. Create a deployment directory, for example `/srv/openbudget`, and copy [`deploy/compose.yaml`](deploy/compose.yaml) into it from the release you install. Run every command below from that directory.

2. Create `.env` with the URL users will open:

   ```sh
   OPENBUDGET_ORIGIN=http://localhost:3000
   OPENBUDGET_IMAGE=ghcr.io/soodoh/openbudget:X.Y.Z
   ```

3. Generate the secret file, readable only by the container's UID 1000:

   ```sh
   mkdir -p secrets
   openssl rand -base64 48 | tr -d '\n' > secrets/better_auth_secret
   sudo chown 1000:1000 secrets/*
   sudo chmod 0400 secrets/*
   ```

4. Start it, and wait until `docker compose ps` shows `openbudget` as `(healthy)`:

   ```sh
   docker compose up -d
   docker compose ps
   ```

5. Open the origin and register the first account. The port is published on `127.0.0.1` only; put a reverse proxy with TLS in front to serve other machines.

## Development

See [AGENTS.md](AGENTS.md) and [apps/web/TESTING.md](apps/web/TESTING.md). `bun install`, then `bun run dev`.

## License

[AGPL-3.0](LICENSE)
