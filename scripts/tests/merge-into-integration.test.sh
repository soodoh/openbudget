#!/usr/bin/env bash
set -euo pipefail

merge="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/merge-into-integration.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
repo="$tmp/repo"
git init -q -b main "$repo"
cd "$repo"
git config user.name 'Merge Test'
git config user.email 'merge@example.test'
git config core.hooksPath /dev/null

commit() {
	printf '%s\n' "$1" > "$1.txt"
	git add "$1.txt"
	git commit -qm "$1"
}

expect_exit() {
	local want=$1
	shift
	local got=0
	bash "$merge" "$@" > "$tmp/log" 2>&1 || got=$?
	if [[ $got != "$want" ]]; then
		printf 'expected exit %s, got %s for: %s\n' "$want" "$got" "$*" >&2
		cat "$tmp/log" >&2
		exit 1
	fi
}

commit base
git branch integration
git switch -qc first integration
commit first
git switch -q main

# A ticket branch that contains the integration tip fast-forwards it.
expect_exit 0 first integration
test "$(git rev-parse integration)" = "$(git rev-parse first)"
test "$(git branch --show-current)" = main

# A ticket built on main, missing every integration-only commit, is refused as a wrong base.
git switch -qc stray main
commit stray
git switch -q main
expect_exit 3 stray integration
grep -Fq 'wrong base' "$tmp/log"
test "$(git rev-parse integration)" = "$(git rev-parse first)"

# A ticket that predates the latest integration tip needs a real merge.
git switch -qc second first
commit second
git switch -qc third first
commit third
git switch -q main
expect_exit 0 second integration
expect_exit 2 third integration
grep -Fq 'real merge' "$tmp/log"
test "$(git rev-parse integration)" = "$(git rev-parse second)"

# Uncommitted work in the ticket's worktree is refused.
git worktree add -q "$tmp/fourth" -b fourth integration
(cd "$tmp/fourth" && commit fourth && printf 'draft\n' > draft.txt)
expect_exit 4 fourth integration
grep -Fq 'uncommitted' "$tmp/log"
rm "$tmp/fourth/draft.txt"

# When the integration branch is checked out in a worktree, that worktree fast-forwards.
git worktree add -q "$tmp/integration" integration
expect_exit 0 fourth integration
test "$(git -C "$tmp/integration" rev-parse HEAD)" = "$(git rev-parse fourth)"
test -f "$tmp/integration/fourth.txt"

# --push publishes the fast-forwarded integration branch.
git init -q --bare "$tmp/origin.git"
git remote add origin "$tmp/origin.git"
git switch -qc fifth fourth
commit fifth
git switch -q main
expect_exit 0 --push fifth integration
test "$(git --git-dir="$tmp/origin.git" rev-parse integration)" = "$(git rev-parse fifth)"

printf 'Integration merge test passed.\n'
