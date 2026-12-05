#!/usr/bin/env bash
set -euo pipefail

fail() {
	printf 'Implementation handoff: %s\n' "$1" >&2
	exit 1
}

if [[ $# -lt 2 || $# -gt 3 || ( $# -eq 3 && $3 != --smoke ) ]]; then
	fail 'usage: verify-implementation-handoff.sh <assigned-branch> <integration-branch> [--smoke] (run in the assigned worktree)'
fi

assigned_ref="refs/heads/$1"
integration_ref="refs/heads/$2"
cd "$(git rev-parse --show-toplevel)"

verify_clean() {
	local status
	status=$(git status --porcelain=v1 --untracked-files=all)
	[[ -z "$status" ]] || fail 'worktree is not clean; commit or remove outstanding changes before handoff'
}

[[ $(git symbolic-ref -q HEAD) == "$assigned_ref" ]] || fail "expected assigned branch $1"
verify_clean
commit=$(git rev-parse --verify HEAD)
tip=$(git rev-parse --verify "$integration_ref") || fail "integration branch $2 does not exist"
git merge-base --is-ancestor "$tip" "$commit" || fail 'commit does not contain the integration tip'
[[ "$commit" != "$tip" ]] || fail 'assigned branch has no new commits'

# Include the request consumers that production smoke itself exercises.
smoke_paths=$(git diff --name-only --no-renames "$tip" "$commit" -- \
	apps/web/src/routes/api/ apps/web/src/lib/contracts/ apps/web/scripts/smoke-production.ts)
smoke=skipped
if [[ -n "$smoke_paths" || ${3:-} == --smoke ]]; then
	bun run test:smoke >&2 || fail 'production smoke failed'
	smoke=passed
fi

verify_clean
[[ $(git symbolic-ref -q HEAD) == "$assigned_ref" && $(git rev-parse --verify HEAD) == "$commit" ]] || fail 'assigned branch or commit changed during verification'
[[ $(git rev-parse --verify "$integration_ref") == "$tip" ]] || fail 'integration tip changed during verification; update the assigned branch and retry'
printf '{"commit":"%s","smoke":"%s"}\n' "$commit" "$smoke"
