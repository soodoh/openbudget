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
		# bunfig.toml, renovate.json and lefthook.yml are PR-only: they release nothing, but a
		# change to either of the first two must run check:release-age, and a change to
		# lefthook.yml must run the pre-commit typecheck test.
		status=0
		git diff --quiet --no-ext-diff --no-renames "$2...$3" -- \
			.nvmrc Dockerfile .dockerignore apps/web/ deploy/ scripts/ package.json \
			bun.lock turbo.json biome.json .changeset/ .github/workflows/ci.yml \
			.github/workflows/release.yml bunfig.toml renovate.json lefthook.yml || status=$?
		case "$status" in
			0) printf 'false\n' ;;
			1) printf 'true\n' ;;
			*) fail 'could not determine which paths changed' ;;
		esac
		;;
	verify)
		# Jobs before -- follow the web scope; jobs after it run on every PR and must succeed.
		[[ $# -ge 4 ]] || fail 'usage: ci-gate.sh verify <scope result> <web CI needed> <job=result> ... [-- <job=result> ...]'
		[[ $2 == success ]] || fail "scope job did not succeed (got $2)"
		case "$3" in
			true) expected=success ;;
			false) expected=skipped ;;
			*) fail 'scope job did not report whether web CI is needed' ;;
		esac
		shift 3
		jobs=0
		for job in "$@"; do
			if [[ $job == -- ]]; then
				expected=success
				continue
			fi
			result=${job#*=}
			[[ $result == "$expected" ]] || fail "${job%%=*} must be $expected (got ${result:-missing})"
			jobs=$((jobs + 1))
		done
		((jobs)) || fail 'no jobs to verify'
		;;
	*) fail 'usage: ci-gate.sh {pr-scope|verify} ...' ;;
esac
