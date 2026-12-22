# Self-hosting OpenBudget

This guide runs one OpenBudget instance with Docker Compose. The reference file is [`deploy/compose.yaml`](../deploy/compose.yaml); CI runs that exact file in its container smoke test.

- [What you run](#what-you-run)
- [Deployment directory](#deployment-directory)
- [Secrets](#secrets)
- [First start](#first-start)
- [Optional features](#optional-features)
- [Data volume and backups](#data-volume-and-backups)
- [Probes and logs](#probes-and-logs)
- [Upgrading](#upgrading)
- [Configuration reference](#configuration-reference)
- [Verification checklist](#verification-checklist)

## What you run

One container, `ghcr.io/soodoh/openbudget` (linux/amd64 and linux/arm64), running as the non-root user UID/GID `1000:1000`. It keeps its SQLite database in one volume mounted at `/data`, and reads every secret from a read-only file. It serves plain HTTP on port 3000, which the reference file publishes on `127.0.0.1` only. To reach it from other machines, put a reverse proxy in front that terminates TLS, or change the port mapping in a `compose.local.yaml`.

You need a host with Docker Engine and Docker Compose v2.

## Deployment directory

Keep everything for one instance in one directory, for example `/srv/openbudget`, and run every command below from it.

```text
/srv/openbudget/
  compose.yaml         from deploy/ of the release you install
  compose.local.yaml   optional: your own additions (sign-in providers, Bank Sync)
  .env                 non-secret settings
  secrets/             secret files, readable only by UID 1000
```

Create `.env`. Compose reads it automatically; none of its values are secret.

```sh
OPENBUDGET_ORIGIN=https://budget.example.com
OPENBUDGET_IMAGE=ghcr.io/soodoh/openbudget:X.Y.Z
```

- `OPENBUDGET_ORIGIN` is required: the URL users open, with no path. `http://` works too, for example `http://localhost:3000`.
- `OPENBUDGET_IMAGE` defaults to `ghcr.io/soodoh/openbudget:latest`. Pin a release version instead so upgrades happen when you choose.
- `OPENBUDGET_HTTP_PORT` (default `3000`) and `OPENBUDGET_SECRETS_DIR` (default `./secrets`) are optional.

Never put a secret in `.env`, `compose.local.yaml`, or any environment variable. OpenBudget refuses to start when it sees a raw secret variable such as `BETTER_AUTH_SECRET`, and names the `*_FILE` variable to use instead.

## Secrets

| File in `secrets/`         | Needed for                       | Variable                                   | Rotating it                                                                                          |
| -------------------------- | -------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `better_auth_secret`       | always                           | `OPENBUDGET_BETTER_AUTH_SECRET_FILE`       | Replace the file and recreate the container. Every user is signed out.                               |
| `google_client_secret`     | Google sign-in                   | `OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE`     | Rotate it in the Google console, replace the file, recreate the container.                           |
| `github_client_secret`     | GitHub sign-in                   | `OPENBUDGET_GITHUB_CLIENT_SECRET_FILE`     | Rotate it in GitHub, replace the file, recreate the container.                                       |
| `encryption_key`           | Bank Sync, market prices         | `OPENBUDGET_ENCRYPTION_KEY_FILE`           | Add the old key as a line of `encryption_previous_keys`, put a new key here, recreate the container. |
| `encryption_previous_keys` | encryption key rotation          | `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE` | Keep retired keys here while saved credentials may still be sealed under them.                       |
| `bank_sync_cron_secret`    | the external Bank Sync cron call | `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE`    | Replace the file, recreate the container, and update the cron job.                                   |
| `s3_secret_access_key`     | S3-compatible Attachment storage | `OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE`     | Create a new key in your storage provider, replace the file, recreate the container, revoke the old. |

### Generate

Every secret file holds one line, with no surrounding spaces. The one exception is `encryption_previous_keys`, which holds one key per line. Trailing newlines are ignored.

```sh
mkdir -p secrets
openssl rand -base64 48 | tr -d '\n' > secrets/better_auth_secret      # at least 32 characters
openssl rand -base64 32 | tr -d '\n' > secrets/encryption_key          # Bank Sync: exactly 32 bytes, base64 or hex
openssl rand -base64 48 | tr -d '\n' > secrets/bank_sync_cron_secret   # cron trigger: at least 32 characters
```

Google and GitHub client secrets come from their consoles; paste each into its file.

The encryption key is the only way to open saved bank credentials and Market Data API keys. Keep an encrypted copy of `secrets/` off the host.

### Permissions

The container reads the files as UID 1000:

```sh
sudo chown 1000:1000 secrets/*
sudo chmod 0400 secrets/*
```

A file the container cannot read, an empty file, or a value that breaks the rules above refuses startup with a message naming the variable. Setting an optional secret wrongly never turns its feature off silently: fix the file, or remove the variable to turn the feature off.

## First start

```sh
docker compose pull
docker compose up -d
docker compose ps        # wait for openbudget to show (healthy)
docker compose logs openbudget
```

The log shows `[openbudget] Configuration valid (...)`. If the configuration is wrong, the container exits with `[openbudget] Startup aborted (fail-closed):` followed by every problem it found. Then open the origin and register the first account.

## Optional features

Settings that go into the container need a `compose.local.yaml` next to `compose.yaml`. Add it to `.env` with `COMPOSE_FILE=compose.yaml:compose.local.yaml`. Keep only the blocks you use:

```yaml
# compose.local.yaml
services:
  openbudget:
    environment:
      # Google sign-in: both the client ID and the secret file, or neither.
      OPENBUDGET_GOOGLE_CLIENT_ID: your-client-id.apps.googleusercontent.com
      OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE: /run/secrets/google_client_secret
      # GitHub sign-in, likewise.
      OPENBUDGET_GITHUB_CLIENT_ID: your-github-client-id
      OPENBUDGET_GITHUB_CLIENT_SECRET_FILE: /run/secrets/github_client_secret
      # Bank Sync and market prices.
      OPENBUDGET_ENCRYPTION_KEY_FILE: /run/secrets/encryption_key
      # Scheduled Transaction and loan interest catch-up across all budgets, every 60 seconds (0 or unset: off).
      OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS: "60000"
      # Public API: requests per minute per token (default 300, 0: no limit), and
      # the origins of browser-based companion apps allowed to call it.
      OPENBUDGET_API_RATE_LIMIT_PER_MIN: "300"
      OPENBUDGET_API_CORS_ORIGINS: https://app.example.com,http://localhost:5173
      # Optional: keep Attachments in an S3-compatible bucket instead of the data
      # volume (see "Storing Attachments in S3"). Uncomment all of these lines,
      # the `s3_secret_access_key` entries below, and fill in your own values;
      # left as is, Attachments stay on the data volume.
      # OPENBUDGET_STORAGE_DRIVER: s3
      # OPENBUDGET_S3_ENDPOINT: https://minio.example.com:9000
      # OPENBUDGET_S3_REGION: us-east-1
      # OPENBUDGET_S3_BUCKET: openbudget-attachments
      # OPENBUDGET_S3_ACCESS_KEY_ID: your-access-key-id
      # OPENBUDGET_S3_FORCE_PATH_STYLE: "true"
      # OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE: /run/secrets/s3_secret_access_key
    secrets:
      - google_client_secret
      - github_client_secret
      - encryption_key
      # - s3_secret_access_key

secrets:
  # s3_secret_access_key:
  #   file: ${OPENBUDGET_SECRETS_DIR:-./secrets}/s3_secret_access_key
  google_client_secret:
    file: ${OPENBUDGET_SECRETS_DIR:-./secrets}/google_client_secret
  github_client_secret:
    file: ${OPENBUDGET_SECRETS_DIR:-./secrets}/github_client_secret
  encryption_key:
    file: ${OPENBUDGET_SECRETS_DIR:-./secrets}/encryption_key
```

Bank Sync syncs on an in-process schedule. To drive it from an external cron job instead, set `OPENBUDGET_SYNC_SCHEDULER_ENABLED: "false"`, mount `bank_sync_cron_secret` at `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE`, and have cron call:

```sh
curl -X POST -H "Authorization: Bearer $(cat secrets/bank_sync_cron_secret)" https://budget.example.com/api/bank-sync/run
```

### Public API limits and CORS

`/api/v1` rate-limits each Personal Access Token on its own, over a sliding 60 seconds. `OPENBUDGET_API_RATE_LIMIT_PER_MIN` sets the limit: `300` by default, and `0` turns the limiter off, which suits a trusted LAN. The most it accepts is `10000`. A request over the limit gets `429 Too Many Requests` with a `Retry-After` header (seconds until the token's oldest counted request leaves the window). Every `/api/v1` response from a limited token also carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`. Counts live in memory, so a restart clears them. Requests that fail authentication are not counted against any token.

Browsers block a web app on another origin from calling `/api/v1` unless the server allows it. `OPENBUDGET_API_CORS_ORIGINS` is a comma-separated list of origins, each as `scheme://host[:port]` with no path, for example `https://app.example.com,http://localhost:5173`. `/api/v1` answers preflight requests and adds `Access-Control-Allow-Origin` only for origins on the list; `*` is not accepted. The list is empty by default, so no browser origin is allowed. It never applies to the routes the OpenBudget web app itself uses, and it does not make session cookies work on `/api/v1`: companions always send `Authorization: Bearer ob_pat_…`.

### FX rates for foreign-currency Holdings

Holdings priced in another currency are converted into the budget's currency with daily rates from [Frankfurter](https://frankfurter.dev), which needs no API key. When Frankfurter fails or does not list a currency, OpenBudget falls back to ExchangeRate-API's open access endpoint (`https://open.er-api.com`). Rates are cached in the database, one per currency pair per day; when no provider answers, the most recent cached rate is used and marked stale, and the request is retried after 10 minutes. `OPENBUDGET_FRANKFURTER_BASE_URL` points the instance at another Frankfurter server, and a budget Owner can set one budget's server in **Settings > Market Data**. Rates from a budget's own server are cached separately and used only by budgets set to that server, and changing the server takes effect on the next page load. Every FX request goes only to public HTTPS hosts: a server on a private network or loopback address is refused.

### Market prices for Holdings

A budget Owner can add their own API key for [Tiingo](https://www.tiingo.com) (US stocks, ETFs and mutual funds), [Twelve Data](https://twelvedata.com) (stocks and ETFs worldwide) or the [CoinGecko Demo API](https://www.coingecko.com/en/api) (cryptocurrencies) in **Settings > Market Data**. The keys are encrypted in the database, so this needs `OPENBUDGET_ENCRYPTION_KEY_FILE`; without it, manual prices and FX rates still work. Keys are sent only to their own provider, in a request header, and are never part of a Budget Backup.

Once a day, starting after midnight in the budget's timezone, OpenBudget fetches the prices it does not have yet and records each Investment Account's value for the Net Worth report. A symbol is fetched once a day for the whole instance, and a failed refresh is retried after 15 minutes, then at growing intervals. `OPENBUDGET_SYNC_SCHEDULER_ENABLED: "false"` turns this schedule off too. The Bank Sync cron call does not replace it, so prices and Net Worth history then update only when an Owner or Editor uses **Refresh Prices**, which works at most every 5 minutes per budget.

Accounts linked through Plaid also sync their Holdings: quantities, average cost, cash and the institution's own prices, so they have a value without a market data key. A more recent price from a market data provider is used instead, and a manual price always wins.

## Data volume and backups

The named volume `openbudget-data` is mounted at `/data` and holds `sqlite.db` with its `-wal` and `-shm` files, and the `attachments/` directory. That directory keeps every transaction **Attachment** (an image or PDF) as one file per Attachment, at `attachments/<budget ID>/<attachment ID>`. The database stores only each file's name, type, size and checksum, so back up the whole volume, never `sqlite.db` alone. With the [`s3` driver](#storing-attachments-in-s3) the files live in the bucket instead, so back up the bucket alongside `sqlite.db`. New named volumes take their owner (`1000:1000`, mode `0750`) from the image. A bind mount must be created and given to UID 1000 before the first start; OpenBudget never changes ownership itself and refuses to start on a directory it cannot write.

To back up, stop the container and copy the volume. The copy includes `sqlite.db` and `attachments/` together, so they stay consistent:

```sh
docker compose stop openbudget
docker run --rm -v openbudget_openbudget-data:/data -v "$PWD":/backup alpine tar czf /backup/openbudget-data.tgz -C /data .
docker compose start openbudget
```

### Attachment limits

Uploads accept JPEG, PNG, WebP and HEIC images and PDFs only, checked from the file's contents. Two settings cap them; both take a whole number:

- `OPENBUDGET_ATTACHMENT_MAX_BYTES`: the largest file, in bytes. Default `10485760` (10 MiB), at most `1073741824` (1 GiB). A larger upload gets `413`. OpenBudget reads each upload into memory and briefly holds about three copies while parsing it, so allow roughly three times this value of RAM for each upload running at once.
- `OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION`: how many Attachments one transaction can hold. Default `5`. One more gets `409`.

A reverse proxy has its own body limit (nginx defaults to 1 MB with `client_max_body_size`). Raise it to at least the maximum file size, or the proxy refuses uploads before they reach OpenBudget.

Deleting an Attachment, or the transaction or Budget it belongs to, deletes its file once the database change is saved. A file that cannot be deleted then (the error is logged) stays on a queue in the database and is retried by a later drain, after the files queued since. Each drain deletes at most 25 files, so a large delete finishes over several drains. A **Fresh Start** keeps the archived Budget's Attachments.

An orphan sweep keeps storage in line with the database after a crash or an interrupted delete. It runs on an interval, waiting one interval after startup before its first run. Each run deletes every file still on the deletion queue, then every file that no Attachment refers to and that is older than a grace period, so an upload still being written keeps its file. A file it cannot delete is retried on every run, with no limit. The log notes it on its 1st, 2nd, 4th, 8th, ... failed run in a row, then every 32nd, so a stuck file does not fill the log. Fix the storage permissions or delete the file by hand to clear it. It only lists and deletes files, so it works the same with `local` and `s3`.

- `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS`: how often it runs, in milliseconds. Default `86400000` (24 hours), at most `2147483647`; `0` turns it off.
- `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS`: how old, in milliseconds, a file with no Attachment must be before the sweep deletes it. Default `3600000` (1 hour), at least `1`. Keep it longer than your slowest upload takes.

With the `s3` driver each run lists every object in the bucket, so keep the bucket for OpenBudget alone. The sweep skips keys holding anything but letters, digits, `-`, `_` and `/` (so `photo.jpg` is safe), but it deletes any other object older than the grace period, such as `exports/2026`, that no Attachment refers to.

`OPENBUDGET_STORAGE_DRIVER` picks where files go: `local` (the default: the `attachments/` directory above) or `s3`. Any other value refuses startup.

### Storing Attachments in S3

The `s3` driver keeps Attachment files in a bucket on AWS S3 or any S3-compatible store (Cloudflare R2, MinIO, Backblaze B2). Nothing else changes: the database, the API and the app behave as with `local`. Create a private bucket and a key that can read, write, list and delete objects in it, then set:

- `OPENBUDGET_STORAGE_DRIVER=s3`
- `OPENBUDGET_S3_BUCKET`: the bucket name.
- `OPENBUDGET_S3_REGION`: the bucket's region. Stores that ignore regions still need one: use `auto` for R2 and `us-east-1` for MinIO.
- `OPENBUDGET_S3_ACCESS_KEY_ID`: the key's ID. It identifies the key and is not secret, so it is a plain setting.
- `OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE`: the path of a file holding the key's secret. Like every secret, it never goes in an environment variable: a raw `OPENBUDGET_S3_SECRET_ACCESS_KEY` or `S3_SECRET_ACCESS_KEY` refuses startup. Temporary credentials are not supported: an `S3_SESSION_TOKEN` or `AWS_SESSION_TOKEN` in the environment refuses startup while `s3` is selected.
- `OPENBUDGET_S3_ENDPOINT`: the store's `http://` or `https://` address with no path (a path refuses startup), for example `https://minio.example.com:9000` or `https://<account ID>.r2.cloudflarestorage.com`. Leave it unset for AWS S3.
- `OPENBUDGET_S3_FORCE_PATH_STYLE`: `true` or `false` (default `false`). `false` puts the bucket in the hostname (`<bucket>.<endpoint host>`); `true` puts it in the URL path, which MinIO and most self-hosted stores need. Where the hostname form cannot work, OpenBudget uses the path form even with `false`: an endpoint that is an IP address or a single name without dots (`http://minio:9000`, `http://localhost:9000`), and a bucket name that is not one lowercase DNS label (for example one with dots or `_`).

With `s3` selected, OpenBudget refuses to start and names every missing or invalid setting. It does not contact the bucket at startup, so check the first upload after you switch. Store the secret as `secrets/s3_secret_access_key` and mount it as in the `compose.local.yaml` example under [Optional features](#optional-features).

Objects are private. OpenBudget never creates public or presigned URLs: every download streams through the app after the usual sign-in and Budget membership checks, so keep the bucket closed to public access. Switching drivers does not move existing files, so copy `attachments/` into the bucket (one object per file, key `<budget ID>/<attachment ID>`) before you switch.

**Back up the bucket together with `sqlite.db`.** A volume backup no longer holds the files, and a bucket backup alone has no way to tell which Attachment each file is. Use your provider's versioning or replication for the bucket, and take both backups at the same time so they match.

## Probes and logs

| Path            | Answers                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| `/health/live`  | `200 {"status":"ok"}` while the process serves HTTP.                                                 |
| `/health/ready` | `200 {"status":"ok"}` once the database is open and migrated; `503 {"status":"unavailable"}` before. |

Both answer `GET` and `HEAD` with `cache-control: no-store`. The image's `HEALTHCHECK` polls `/health/ready`. Logs go to stdout and stderr (`docker compose logs openbudget`) and never contain secret values.

## Upgrading

Back up first (see above), then pull and recreate:

```sh
docker compose pull
docker compose up -d
```

Migrations run at startup. Read the release notes in [the changelog](../apps/web/CHANGELOG.md) before each upgrade.

### From an image before 0.3

Images before 0.3 ran as root, kept the database in `/app/apps/web/data`, and read secrets from environment variables. The new image refuses to start until all three are changed, and prints the step it is missing. It never moves or re-owns data by itself.

1. Stop the old container and back up its data volume.
2. Move every secret into a file, keeping its current value, and point the matching `*_FILE` variable at it. Keeping `OPENBUDGET_ENCRYPTION_KEY` unchanged is what keeps saved bank credentials readable (see [Secrets](#secrets) and the [configuration reference](#configuration-reference)). Remove `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_SECRET`, `OPENBUDGET_ENCRYPTION_KEY`, `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS` (now one key per line), and `BANK_SYNC_CRON_SECRET` from the environment.
3. Mount the existing volume at `/data` instead of `/app/apps/web/data`, and remove `DATABASE_URL`. In Compose, use the volume as the `openbudget-data` volume (for example `external: true` with `name:` set to its name).
4. Give the volume to UID 1000, once:

   ```sh
   docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data
   ```

5. Rename the remaining variables (old names still work for now, with a warning in the log) and start the new image.

## Configuration reference

| Variable                                            | Secret file | Replaces (deprecated or refused)                                      | Default                             |
| --------------------------------------------------- | ----------- | --------------------------------------------------------------------- | ----------------------------------- |
| `OPENBUDGET_ORIGIN`                                 | no          | `BETTER_AUTH_URL`                                                     | required                            |
| `OPENBUDGET_DATA_DIR`                               | no          | `DATABASE_URL` (the file is now always `sqlite.db` in this directory) | `/data` in the image                |
| `OPENBUDGET_BETTER_AUTH_SECRET_FILE`                | yes         | `BETTER_AUTH_SECRET` (refused)                                        | required                            |
| `OPENBUDGET_GOOGLE_CLIENT_ID`                       | no          | `GOOGLE_CLIENT_ID`                                                    | unset: Google sign-in off           |
| `OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE`              | yes         | `GOOGLE_CLIENT_SECRET` (refused)                                      | unset: Google sign-in off           |
| `OPENBUDGET_GITHUB_CLIENT_ID`                       | no          | `GITHUB_CLIENT_ID`                                                    | unset: GitHub sign-in off           |
| `OPENBUDGET_GITHUB_CLIENT_SECRET_FILE`              | yes         | `GITHUB_CLIENT_SECRET` (refused)                                      | unset: GitHub sign-in off           |
| `OPENBUDGET_ENCRYPTION_KEY_FILE`                    | yes         | `OPENBUDGET_ENCRYPTION_KEY` (refused)                                 | unset: Bank Sync, market prices off |
| `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE`          | yes         | `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS` (refused)                       | none                                |
| `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE`             | yes         | `BANK_SYNC_CRON_SECRET` (refused)                                     | unset: cron trigger off             |
| `OPENBUDGET_SYNC_SCHEDULER_ENABLED`                 | no          | `SYNC_SCHEDULER_ENABLED`                                              | `true`                              |
| `OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS` | no          | `SCHEDULED_TRANSACTION_TICK_INTERVAL_MS`                              | `0` (off)                           |
| `OPENBUDGET_API_RATE_LIMIT_PER_MIN`                 | no          |                                                                       | `300` (`0`: no limit; max `10000`)  |
| `OPENBUDGET_API_CORS_ORIGINS`                       | no          |                                                                       | none: no origin allowed             |
| `OPENBUDGET_FRANKFURTER_BASE_URL`                   | no          | `FRANKFURTER_BASE_URL`                                                | `https://api.frankfurter.dev`       |
| `OPENBUDGET_STORAGE_DRIVER`                         | no          |                                                                       | `local` (or `s3`)                   |
| `OPENBUDGET_S3_ENDPOINT`                            | no          |                                                                       | unset: AWS S3                       |
| `OPENBUDGET_S3_REGION`                              | no          |                                                                       | required with `s3`                  |
| `OPENBUDGET_S3_BUCKET`                              | no          |                                                                       | required with `s3`                  |
| `OPENBUDGET_S3_ACCESS_KEY_ID`                       | no          |                                                                       | required with `s3`                  |
| `OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE`              | yes         | `OPENBUDGET_S3_SECRET_ACCESS_KEY`, `S3_SECRET_ACCESS_KEY` (refused)   | required with `s3`                  |
| `OPENBUDGET_S3_FORCE_PATH_STYLE`                    | no          |                                                                       | `false`                             |
| `OPENBUDGET_ATTACHMENT_MAX_BYTES`                   | no          |                                                                       | `10485760` (10 MiB)                 |
| `OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION`         | no          |                                                                       | `5`                                 |
| `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS`    | no          |                                                                       | `86400000` (24 hours; `0`: off)     |
| `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS`       | no          |                                                                       | `3600000` (1 hour)                  |

A deprecated name that disagrees with its new name refuses startup. `HOST` and `PORT` keep their usual meaning.

## Verification checklist

- [ ] `docker compose ps` shows `openbudget` as `(healthy)`.
- [ ] `curl -s http://127.0.0.1:3000/health/ready` prints `{"status":"ok"}`.
- [ ] The log shows `Configuration valid` and no deprecation warnings.
- [ ] `docker compose exec openbudget id -u` prints `1000`.
- [ ] `ls -ln secrets/` shows every file owned by `1000` with mode `-r--------`.
- [ ] You can sign in at the origin, and your budgets are there after an upgrade.
- [ ] A backup of the data volume and an encrypted copy of `secrets/` exist off the host.
