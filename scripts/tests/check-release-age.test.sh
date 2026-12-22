#!/usr/bin/env bash
set -euo pipefail

check="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-release-age.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# repo <name> <bunfig.toml contents> <renovate.json contents> builds a throwaway root.
repo() {
	mkdir -p "$tmp/$1"
	printf '%s\n' "$2" > "$tmp/$1/bunfig.toml"
	printf '%s\n' "$3" > "$tmp/$1/renovate.json"
}

expect_failure() {
	local root="$tmp/$1"
	shift
	if bash "$check" "$root" >"$tmp/stdout" 2>"$tmp/stderr"; then
		printf 'expected the check to fail in %s\n' "$root" >&2
		exit 1
	fi
	local diagnostic
	for diagnostic in "$@"; do
		grep -Fq -- "$diagnostic" "$tmp/stderr" || {
			printf 'missing diagnostic: %s\n' "$diagnostic" >&2
			cat "$tmp/stderr" >&2
			exit 1
		}
	done
}

three_days=$'[install]\nminimumReleaseAge = 259200'
renovate='{"minimumReleaseAge": "3 days"}'

repo same "$three_days" "$renovate"
bash "$check" "$tmp/same" >/dev/null

repo one-day $'[install]\nminimumReleaseAge = 1\n' '{"minimumReleaseAge": "1 day"}'
expect_failure one-day 'bunfig.toml has 1 seconds' 'renovate.json has 1 day (86400 seconds)'

repo shorter-bunfig $'[install]\nminimumReleaseAge = 86400' "$renovate"
expect_failure shorter-bunfig 'bunfig.toml has 86400 seconds' 'renovate.json has 3 days (259200 seconds)'

repo longer-renovate "$three_days" '{"minimumReleaseAge": "7 days"}'
expect_failure longer-renovate 'bunfig.toml has 259200 seconds' 'renovate.json has 7 days (604800 seconds)'

# The setting only counts under [install].
repo wrong-section $'[test]\nminimumReleaseAge = 259200' "$renovate"
expect_failure wrong-section 'bunfig.toml has no [install] minimumReleaseAge'

repo no-renovate-age "$three_days" '{}'
expect_failure no-renovate-age 'renovate.json has no minimumReleaseAge'

repo unknown-unit "$three_days" '{"minimumReleaseAge": "72 hours"}'
expect_failure unknown-unit 'renovate.json minimumReleaseAge "72 hours"'

repo no-bunfig "$three_days" "$renovate"
rm "$tmp/no-bunfig/bunfig.toml"
expect_failure no-bunfig 'no bunfig.toml'

printf 'Release age check tests passed.\n'
