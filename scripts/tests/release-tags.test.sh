#!/usr/bin/env bash
set -euo pipefail

tags="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/release-tags.sh"
image=ghcr.io/soodoh/openbudget
sha=ABCDEF0123456789abcdef0123456789abcdef01

expect_tags() {
	local expected=$1
	shift
	local actual
	actual=$(bash "$tags" "$@")
	if [[ $actual != "$expected" ]]; then
		printf 'release-tags %s\nexpected:\n%s\nactual:\n%s\n' "$*" "$expected" "$actual" >&2
		exit 1
	fi
}

expect_failure() {
	local diagnostic=$1
	shift
	local stderr
	if stderr=$(bash "$tags" "$@" 2>&1 >/dev/null); then
		printf 'expected failure: %s\n' "$diagnostic" >&2
		exit 1
	fi
	[[ $stderr == *"$diagnostic"* ]] || {
		printf 'expected "%s" in: %s\n' "$diagnostic" "$stderr" >&2
		exit 1
	}
}

edge="$image:edge
$image:main
$image:sha-abcdef0"

expect_tags "$edge" "$image/" "$sha"
expect_tags "$edge" "$image" "$sha" ''
expect_tags "$edge
$image:0.3.0
$image:0.3
$image:0
$image:latest" "$image" "$sha" 0.3.0
expect_tags "$edge
$image:1.0.0-rc.1" "$image" "$sha" 1.0.0-rc.1

expect_failure 'usage' "$image"
expect_failure 'image must be non-empty' '' "$sha"
expect_failure 'invalid commit SHA' "$image" not-a-sha
expect_failure 'placeholder version 0.0.0' "$image" "$sha" 0.0.0
expect_failure 'invalid SemVer' "$image" "$sha" v1.2
expect_failure 'invalid SemVer' "$image" "$sha" 01.2.3

printf 'Release tag tests passed.\n'
