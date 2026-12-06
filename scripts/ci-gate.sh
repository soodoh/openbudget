#!/usr/bin/env bash
set -euo pipefail

fail() {
	printf 'CI gate: %s\n' "$*" >&2
	exit 1
}

case ${1:-} in
	pr-scope)
		[[ $# -eq 3 ]] || fail 'usage: ci-gate.sh pr-scope <base> <head>'
		# Keep this path list in sync with CI's push trigger so releases are unchanged.
		status=0
		git diff --quiet --no-ext-diff --no-renames "$2...$3" -- \
			.nvmrc Dockerfile .dockerignore apps/web/ scripts/ package.json \
			bun.lock turbo.json biome.json .changeset/ .github/workflows/ci.yml \
			.github/workflows/release.yml .github/workflows/docker-publish.yml || status=$?
		case "$status" in
			0) printf 'false\n' ;;
			1) printf 'true\n' ;;
			*) fail 'could not determine which paths changed' ;;
		esac
		;;
	verify)
		[[ $# -ge 4 ]] || fail 'usage: ci-gate.sh verify <scope result> <web CI needed> <job=result> ...'
		[[ $2 == success ]] || fail "scope job did not succeed (got $2)"
		case "$3" in
			true) expected=success ;;
			false) expected=skipped ;;
			*) fail 'scope job did not report whether web CI is needed' ;;
		esac
		shift 3
		for job in "$@"; do
			result=${job#*=}
			[[ $result == "$expected" ]] || fail "${job%%=*} must be $expected (got ${result:-missing})"
		done
		;;
	*) fail 'usage: ci-gate.sh {pr-scope|verify} ...' ;;
esac
