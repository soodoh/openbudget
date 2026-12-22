#!/usr/bin/env bash
# Fails when the dependency cooldown differs between renovate.json, which limits the versions
# Renovate proposes, and bunfig.toml, which limits the versions Bun resolves into bun.lock.
# Usage: check-release-age.sh [repo-root]
set -euo pipefail

root=${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}

fail() {
	printf 'release age: %s\n' "$*" >&2
	exit 1
}

command -v bun >/dev/null || fail 'bun is required'
command -v jq >/dev/null || fail 'jq is required'
[[ -f $root/bunfig.toml ]] || fail "no bunfig.toml in $root"
[[ -f $root/renovate.json ]] || fail "no renovate.json in $root"

bun_seconds=$(bun -e 'const config = Bun.TOML.parse(await Bun.file(process.argv[1]).text());
process.stdout.write(String(config.install?.minimumReleaseAge ?? ""));' "$root/bunfig.toml") ||
	fail 'cannot read bunfig.toml'
[[ -n $bun_seconds ]] || fail 'bunfig.toml has no [install] minimumReleaseAge'

renovate_age=$(jq -r '.minimumReleaseAge // empty' "$root/renovate.json") || fail 'cannot read renovate.json'
[[ -n $renovate_age ]] || fail 'renovate.json has no minimumReleaseAge'
[[ $renovate_age =~ ^([1-9][0-9]*)\ days?$ ]] ||
	fail "renovate.json minimumReleaseAge \"$renovate_age\" is not '<n> days', the only form this check reads"
renovate_seconds=$((BASH_REMATCH[1] * 86400))

[[ $bun_seconds == "$renovate_seconds" ]] ||
	fail "bunfig.toml has $bun_seconds seconds but renovate.json has $renovate_age ($renovate_seconds seconds); change them together"

printf 'Release age matches: %s.\n' "$renovate_age"
