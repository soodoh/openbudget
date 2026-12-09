#!/usr/bin/env bash
# Prints the container image tags for one Release run, one per line.
#
# Every run: edge, main (the branch tag earlier releases published), sha-<7>.
# A stable release X.Y.Z adds X.Y.Z, X.Y, X, and latest; a prerelease adds only its version.
set -euo pipefail

fail() {
	printf 'release-tags: %s\n' "$*" >&2
	exit 1
}

[[ $# -eq 2 || $# -eq 3 ]] || fail 'usage: release-tags.sh <image> <commit sha> [released version]'
image=${1%/}
sha=$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')
version=${3:-}

[[ -n $image ]] || fail 'image must be non-empty'
[[ $sha =~ ^[0-9a-f]{7,40}$ ]] || fail "invalid commit SHA \"$2\""
printf '%s\n' "$image:edge" "$image:main" "$image:sha-${sha:0:7}"
[[ -n $version ]] || exit 0

[[ $version != 0.0.0 ]] || fail 'refusing to publish the placeholder version 0.0.0'
semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$'
[[ $version =~ $semver ]] || fail "invalid SemVer version \"$version\""
major=${BASH_REMATCH[1]}
minor=${BASH_REMATCH[2]}
if [[ -n ${BASH_REMATCH[4]} ]]; then
	printf '%s\n' "$image:$version"
	exit 0
fi
printf '%s\n' "$image:$version" "$image:$major.$minor" "$image:$major" "$image:latest"
