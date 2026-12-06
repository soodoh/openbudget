#!/usr/bin/env bash
set -euo pipefail

fail() {
	printf 'Integrate handoff: %s\n' "$1" >&2
	exit 1
}

if [[ $# -lt 3 || $# -gt 4 || ( $# -eq 4 && $4 != --smoke ) ]]; then
	fail 'usage: integrate-implementation-handoff.sh <integration-worktree> <assigned-branch> <integration-branch> [--smoke] (run in the assigned worktree)'
fi

command -v jq >/dev/null || fail 'jq is required to read the handoff receipt'
integration=$(cd -- "$1" && pwd -P) || fail 'integration worktree does not exist'
assigned_branch=$2
integration_branch=$3
assigned_ref="refs/heads/$assigned_branch"
integration_ref="refs/heads/$integration_branch"
smoke_flag=${4:-}
[[ "$assigned_ref" != "$integration_ref" ]] || fail 'assigned and integration branches must differ'
assigned=$(git rev-parse --show-toplevel)
common_dir=$(git -C "$assigned" rev-parse --path-format=absolute --git-common-dir)
[[ $(git -C "$integration" rev-parse --path-format=absolute --git-common-dir) == "$common_dir" ]] || fail 'worktrees must belong to the same repository'
gate="$integration/scripts/verify-implementation-handoff.sh"
[[ -f "$gate" ]] || fail 'integration checkout does not have the handoff gate'

# Hold the lock across synchronization, smoke, and fast-forward: a second
# ready worktree must gate against the tip produced by the first one.
lock="$common_dir/openbudget-integration.lock"
[[ -w "$common_dir" ]] || fail "cannot write to $common_dir"
SECONDS=0
until mkdir "$lock" 2>/dev/null; do
	[[ ! -e "$lock" || -d "$lock" ]] || fail "could not acquire $lock"
	(( SECONDS < 300 )) || fail "timed out waiting for $lock"
	sleep 1
done
trap 'rmdir "$lock"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

verify_checkout() {
	local checkout=$1 ref=$2 name=$3 git_dir state status
	[[ $(git -C "$checkout" symbolic-ref -q HEAD) == "$ref" ]] || fail "expected $name branch ${ref#refs/heads/}"
	git_dir=$(git -C "$checkout" rev-parse --absolute-git-dir)
	for state in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply sequencer; do
		[[ ! -e "$git_dir/$state" ]] || fail "$name worktree has an unfinished Git operation ($state)"
	done
	status=$(git -C "$checkout" status --porcelain=v1 --untracked-files=all)
	[[ -z "$status" ]] || fail "$name worktree is not clean"
}

verify_checkout "$assigned" "$assigned_ref" assigned
verify_checkout "$integration" "$integration_ref" integration
candidate=$(git -C "$assigned" rev-parse HEAD)
tip=$(git -C "$integration" rev-parse HEAD)
if git merge-base --is-ancestor "$candidate" "$tip"; then
	fail 'assigned branch has no new commits'
fi

if ! git merge-base --is-ancestor "$tip" "$candidate"; then
	base=$(git merge-base "$tip" "$candidate") || fail 'worktrees have no shared commit history'
	# Even clean Git merges can combine two migrations with the same number.
	assigned_drizzle=$(git diff --name-only "$base" "$candidate" -- apps/web/drizzle/)
	integration_drizzle=$(git diff --name-only "$base" "$tip" -- apps/web/drizzle/)
	if [[ -n "$assigned_drizzle" && -n "$integration_drizzle" ]]; then
		fail 'both branches changed Drizzle migrations; reconcile the assigned branch and preserve its original SQL before retrying'
	fi
	if ! preflight=$(git merge-tree --write-tree --name-only "$candidate" "$tip"); then
		printf '%s\n' "$preflight" >&2
		fail 'could not merge cleanly; reconcile the assigned branch before retrying'
	fi
	git -C "$assigned" merge --no-edit --no-autostash --no-overwrite-ignore "$tip" >&2 || fail 'could not synchronize the assigned branch; inspect the worktree'
fi

synced=$(git -C "$assigned" rev-parse HEAD)
if [[ -n "$smoke_flag" ]]; then
	receipt=$(cd "$assigned" && bash "$gate" "$assigned_branch" "$integration_branch" "$smoke_flag") || fail 'handoff gate failed'
else
	receipt=$(cd "$assigned" && bash "$gate" "$assigned_branch" "$integration_branch") || fail 'handoff gate failed'
fi
verified=$(jq -ser 'select(length == 1) | .[0] | select(.smoke == "passed" or .smoke == "skipped") | .commit | strings' <<< "$receipt") || fail 'invalid handoff gate receipt'
verify_checkout "$assigned" "$assigned_ref" assigned
verify_checkout "$integration" "$integration_ref" integration
[[ "$verified" == "$synced" && $(git -C "$assigned" rev-parse HEAD) == "$verified" ]] || fail 'assigned commit changed during verification'
[[ $(git -C "$integration" rev-parse HEAD) == "$tip" ]] || fail 'integration tip changed during verification; retry'

git -C "$integration" merge --ff-only --no-autostash --no-overwrite-ignore "$verified" >&2 || fail 'could not fast-forward the integration worktree'
[[ $(git -C "$integration" rev-parse HEAD) == "$verified" ]] || fail 'integration worktree did not reach the verified commit'
printf '%s\n' "$receipt"
