#!/usr/bin/env bash
set -euo pipefail

check="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-shell.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# script <repo> <path> <body> writes a bash script and tracks it in the throwaway repo.
script() {
	local root="$tmp/$1"
	[[ -d $root ]] || git init -q "$root"
	mkdir -p "$(dirname "$root/$2")"
	printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "$3" > "$root/$2"
	git -C "$root" add -- "$2"
}

expect_pass() {
	bash "$check" "$tmp/$1" >"$tmp/output" 2>&1 || {
		printf 'expected the check to pass in %s\n' "$1" >&2
		cat "$tmp/output" >&2
		exit 1
	}
}

expect_failure() {
	local name=$1
	shift
	if bash "$check" "$tmp/$name" >"$tmp/output" 2>&1; then
		printf 'expected the check to fail in %s\n' "$name" >&2
		exit 1
	fi
	local diagnostic
	for diagnostic in "$@"; do
		grep -Fq -- "$diagnostic" "$tmp/output" || {
			printf 'missing diagnostic in %s: %s\n' "$name" "$diagnostic" >&2
			cat "$tmp/output" >&2
			exit 1
		}
	done
}

# The failing first command would not stop either function: a condition turns set -e off.
in_condition='copy() {
	false
	echo copied
}
if copy; then
	echo ran
fi'
# shellcheck disable=SC2016 # The fixture script expands $1, not this one.
unquoted='rm -f $1'

script clean scripts/ok.sh 'echo ok'
expect_pass clean

script condition apps/web/scripts/copy.sh "$in_condition"
expect_failure condition 'apps/web/scripts/copy.sh' SC2310

# Tests call functions in conditions to assert failures, but still get the default checks.
script test-condition scripts/tests/copy.test.sh "$in_condition"
expect_pass test-condition
script test-default scripts/tests/copy.test.sh "$unquoted"
expect_failure test-default SC2086

# One run reports both groups.
script both scripts/copy.sh "$in_condition"
script both scripts/tests/copy.test.sh "$unquoted"
expect_failure both SC2310 SC2086

# shellcheck disable=SC2016 # The fixture script expands $value, not this one.
script substitution scripts/name.sh 'name() {
	false
	echo name
}
value=$(name)
echo "$value"'
expect_pass substitution

# Vendored skills and untracked files are not linted.
script skipped scripts/ok.sh 'echo ok'
script skipped .agents/skills/vendored/run.sh "$unquoted"
printf '%s\n' "$unquoted" > "$tmp/skipped/scripts/untracked.sh"
expect_pass skipped

git init -q "$tmp/empty"
expect_failure empty 'no tracked shell scripts'

mkdir "$tmp/not-a-repo"
GIT_CEILING_DIRECTORIES="$tmp" expect_failure not-a-repo 'cannot list the tracked shell scripts'

mkdir "$tmp/no-tools"
PATH="$tmp/no-tools" "$BASH" "$check" "$tmp/clean" >"$tmp/output" 2>&1 && {
	printf 'expected the check to fail without shellcheck\n' >&2
	exit 1
}
grep -Fq 'shellcheck is required' "$tmp/output"

printf 'check-shell test passed.\n'
