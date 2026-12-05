#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
	echo "Usage: $0 <base-ref> <migration-name>" >&2
	echo "Example: $0 feat/my-integration-branch add_feature_column" >&2
	exit 1
fi

BASE_REF="$1"
MIGRATION_NAME="$2"

git rev-parse --verify "$BASE_REF" >/dev/null

# Reset Drizzle migration artifacts cleanly to the integration base ref
# while preserving the merged apps/web/src/db/schema.ts in the working tree.
rm -rf apps/web/drizzle
git checkout "$BASE_REF" -- apps/web/drizzle

(cd apps/web && bunx drizzle-kit generate --name "$MIGRATION_NAME")

LATEST_SQL="$(ls -1 apps/web/drizzle/*.sql | sort | tail -n 1)"
echo "Generated: ${LATEST_SQL}"
echo "If the original migration contained custom data backfill SQL, re-apply it with '--> statement-breakpoint' and verify with 'bun run db:check'."
