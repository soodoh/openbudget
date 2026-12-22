#!/usr/bin/env bash
set -euo pipefail

check="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/require-changeset.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q -b main
git config user.name 'Require Changeset Test'
git config user.email 'require-changeset@example.test'
git config commit.gpgsign false
git config core.hooksPath /dev/null

# write <path>... creates or appends to each file.
write() {
	local path
	for path in "$@"; do
		mkdir -p "$(dirname "$path")"
		printf 'line\n' >> "$path"
	done
}

commit() {
	git add -A
	git commit -qm "$1"
}

write .changeset/README.md .changeset/pending.md apps/web/src/lib/money.ts apps/web/drizzle/0000_base.sql
commit base

# branch <name> <path>... starts a branch from main that changes the given files.
branch() {
	git switch -q main
	git switch -qc "$1"
	shift
	write "$@"
	commit change
}

# passes <title> <head>
passes() {
	PR_TITLE=$1 bash "$check" main "$2" >"$tmp.out" 2>&1 || {
		printf 'expected "%s" to pass on %s\n' "$1" "$2" >&2
		cat "$tmp.out" >&2
		exit 1
	}
}

# fails <title> <head> <diagnostic>...
fails() {
	local title=$1 head=$2
	shift 2
	if PR_TITLE=$title bash "$check" main "$head" >"$tmp.out" 2>&1; then
		printf 'expected "%s" to fail on %s\n' "$title" "$head" >&2
		exit 1
	fi
	local diagnostic
	for diagnostic in "$@"; do
		grep -Fq -- "$diagnostic" "$tmp.out" || {
			printf 'missing diagnostic: %s\n' "$diagnostic" >&2
			cat "$tmp.out" >&2
			exit 1
		}
	done
}
trap 'rm -rf "$tmp" "$tmp.out"' EXIT

branch web apps/web/src/lib/money.ts
fails 'feat: add a thing' web '"web": minor' 'changeset --empty' apps/web/src/lib/money.ts
for title in 'fix: a thing' 'perf: a thing' 'fix(register): a thing' 'feat!: a thing' 'feat(fx)!: a thing'; do
	fails "$title" web 'add a changeset'
done
fails 'fix: a thing' web '"web": patch'
for title in 'refactor: a thing' 'test: a thing' 'chore: a thing' 'docs: a thing' 'ci: a thing' 'chore: release'; do
	passes "$title" web
done

# Editing the README or a changeset that is already on the base does not count.
write .changeset/README.md .changeset/pending.md
commit 'edit existing changeset files'
fails 'feat: a thing' web 'add a changeset'

# Adding a changeset passes.
printf -- '---\n"web": minor\n---\n\nA change.\n' > .changeset/new-thing.md
commit 'add changeset'
passes 'feat: add a thing' web

# An empty changeset is the opt-out.
branch opt-out apps/web/src/lib/money.ts
printf -- '---\n---\n' > .changeset/empty.md
commit 'add empty changeset'
passes 'fix: a thing' opt-out

# A new README is not a changeset.
git switch -q main
git switch -qc new-readme
git rm -q .changeset/README.md
commit 'remove readme'
git switch -qc readme-added
write .changeset/README.md apps/web/src/lib/money.ts
commit 'add readme'
if PR_TITLE='feat: a thing' bash "$check" new-readme readme-added >"$tmp.out" 2>&1; then
	printf 'a new README counted as a changeset\n' >&2
	exit 1
fi

# Migrations are shipped code.
branch migration apps/web/drizzle/0001_next.sql
fails 'fix: a thing' migration apps/web/drizzle/0001_next.sql

# Deleting or moving shipped code out of the app changes it too.
git switch -q main
git switch -qc removal
git rm -q apps/web/src/lib/money.ts
commit remove
fails 'fix: a thing' removal apps/web/src/lib/money.ts

# Tests, scripts and files outside the shipped paths need none.
branch unshipped apps/web/src/__tests__/lib/money.test.ts apps/web/src/__tests__/test-utils.ts \
	apps/web/src/lib/money.test.tsx apps/web/scripts/seed.ts scripts/tool.sh apps/web/package.json
passes 'fix: a thing' unshipped

# Only the branch's own changes count, not what main gained since it forked.
branch behind README.md
git switch -q main
write apps/web/src/lib/later.ts
commit 'advance main'
passes 'fix: a thing' behind

# A diff that cannot be computed fails instead of passing.
fails 'feat: a thing' missing 'could not determine'

printf 'Required changeset tests passed.\n'
