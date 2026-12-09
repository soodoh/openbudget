---
"web": minor
---

Harden self-hosting: secrets come only from files, configuration fails closed, the container runs as UID 1000 with its data at `/data`, and the image ships for linux/amd64 and linux/arm64.

- Every secret is read from a read-only file named by an `OPENBUDGET_*_FILE` variable. A raw secret in the environment, under its new or its old name, refuses startup and names the file variable to use.
- Startup collects every configuration problem and exits with `[openbudget] Startup aborted (fail-closed):` and the full list. **Behavior change:** an optional setting that is set but invalid no longer turns its feature off with a log line; it refuses startup. This covers an invalid Bank Sync encryption key (Bank Sync used to report itself disabled), invalid retired keys, a short cron secret, a sign-in provider with only its client ID or only its secret, `OPENBUDGET_SYNC_SCHEDULER_ENABLED` other than `true`/`false`, and an out-of-range `OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS`. Unset optional secrets still turn their feature off.
- Google and GitHub sign-in register only when both their client ID and secret file are set.
- The Better Auth secret and origin are passed to Better Auth explicitly.
- New probes: `GET`/`HEAD /health/live` and `/health/ready` (503 until the database is open and migrated), both `cache-control: no-store`. The image has a `HEALTHCHECK` on `/health/ready`.
- New reference deployment `deploy/compose.yaml` and guide `docs/self-hosting.md`.
- `bun run dev` generates a gitignored Better Auth secret file on first run.

## Upgrading

Back up the data volume first. The new image refuses to start until these steps are done, and never moves or re-owns data itself. Details: `docs/self-hosting.md#from-an-image-before-03`.

1. Put each secret, with its current value, in a file readable by UID 1000 (`chown 1000:1000`, `chmod 0400`) and set the file variable. Keep the Bank Sync encryption key unchanged so saved bank credentials stay readable. Retired encryption keys move from a comma-separated variable to a file with one key per line.
2. Mount the data volume at `/data` (it was `/app/apps/web/data`) and remove `DATABASE_URL`. Then give it to UID 1000 once: `docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data`.
3. Rename the other variables. Old names still work, with a deprecation warning; old and new names set to different values refuse startup.

| Old                                      | New                                                  | Secret |
| ---------------------------------------- | ---------------------------------------------------- | ------ |
| `BETTER_AUTH_SECRET`                     | `OPENBUDGET_BETTER_AUTH_SECRET_FILE`                 | yes    |
| `GOOGLE_CLIENT_SECRET`                   | `OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE`               | yes    |
| `GITHUB_CLIENT_SECRET`                   | `OPENBUDGET_GITHUB_CLIENT_SECRET_FILE`               | yes    |
| `OPENBUDGET_ENCRYPTION_KEY`              | `OPENBUDGET_ENCRYPTION_KEY_FILE`                     | yes    |
| `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS`    | `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE`           | yes    |
| `BANK_SYNC_CRON_SECRET`                  | `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE`              | yes    |
| `BETTER_AUTH_URL`                        | `OPENBUDGET_ORIGIN` (now required)                   | no     |
| `DATABASE_URL`                           | `OPENBUDGET_DATA_DIR` (database is `<dir>/sqlite.db`) | no     |
| `GOOGLE_CLIENT_ID`                       | `OPENBUDGET_GOOGLE_CLIENT_ID`                        | no     |
| `GITHUB_CLIENT_ID`                       | `OPENBUDGET_GITHUB_CLIENT_ID`                        | no     |
| `SYNC_SCHEDULER_ENABLED`                 | `OPENBUDGET_SYNC_SCHEDULER_ENABLED`                  | no     |
| `SCHEDULED_TRANSACTION_TICK_INTERVAL_MS` | `OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS`  | no     |

Image tags: every Release run publishes `edge`, `main`, and `sha-<7>`; a release `X.Y.Z` adds `X.Y.Z`, `X.Y`, `X`, and `latest`. Before this release, `latest` and the version tags were also re-pushed on runs without a version bump; now they move only on a release.
