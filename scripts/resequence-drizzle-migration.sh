#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
	echo "Usage: $0 <base-ref> <migration-name>" >&2
	echo "Example: $0 feat/my-integration-branch add_feature_column" >&2
	exit 1
fi

cd "$(git rev-parse --show-toplevel)"
BASE_REF=$(git rev-parse --verify --end-of-options "$1^{commit}")
MIGRATION_NAME="$2"

git cat-file -e "$BASE_REF:apps/web/drizzle"
backup=$(mktemp -d "${TMPDIR:-/tmp}/openbudget-drizzle.XXXXXX")
git archive --format=tar --output="$backup/committed.tar" HEAD apps/web/drizzle
git diff --cached --binary HEAD -- apps/web/drizzle/ > "$backup/staged.patch"
if [[ -d apps/web/drizzle ]]; then
	cp -R apps/web/drizzle "$backup/worktree"
fi
printf 'Original migrations saved to %s (committed.tar, staged.patch, worktree).\n' "$backup"

# Reset migration artifacts to integration without changing the merged schema.
rm -rf apps/web/drizzle
git restore --source="$BASE_REF" --staged --worktree -- apps/web/drizzle

(cd apps/web && bunx drizzle-kit generate --name "$MIGRATION_NAME")

echo "Reapply any custom backfill SQL from the backup with '--> statement-breakpoint'. drizzle-kit drops ON DELETE/ON UPDATE for added FK columns ('ADD <col> ... REFERENCES'), so re-add them by hand. Run 'bun run db:check' and the migration tests before removing the backup."
