#!/usr/bin/env bash
# Fast-forward an integration branch to a finished ticket branch without touching the main checkout.
# Exit codes: 0 merged (or already up to date), 2 needs a real merge, 3 ticket built on the wrong base,
# 4 ticket worktree has uncommitted changes, 1 usage or git error.
set -euo pipefail

usage() {
	printf 'usage: merge-into-integration.sh [--push] <ticket-branch> <integration-branch> [base-ref=main]\n' >&2
	exit 1
}

push=0
if [[ ${1:-} == --push ]]; then
	push=1
	shift
fi
[[ $# -eq 2 || $# -eq 3 ]] || usage
ticket=$1
integration=$2
base=${3:-main}
for ref in "$ticket" "$integration" "$base"; do
	git rev-parse --verify --quiet "$ref^{commit}" >/dev/null || {
		printf 'unknown ref: %s\n' "$ref" >&2
		exit 1
	}
done

# Prints the worktree path that has the given branch checked out, if any.
worktree_for() {
	git worktree list --porcelain | awk -v ref="refs/heads/$1" '
		/^worktree / { path = substr($0, 10) }
		$0 == "branch " ref { print path; exit }'
}

ticket_tree=$(worktree_for "$ticket")
if [[ -n $ticket_tree && -n $(git -C "$ticket_tree" status --porcelain) ]]; then
	printf '%s has uncommitted changes in %s; commit them before merging.\n' "$ticket" "$ticket_tree" >&2
	exit 4
fi

if ! git merge-base --is-ancestor "$integration" "$ticket"; then
	missing=$(git rev-list --count "$ticket..$integration")
	integration_only=$(git rev-list --count "$base..$integration")
	if [[ $integration_only -gt 0 && $missing -eq $integration_only ]]; then
		printf '%s has none of the %s commits on %s since %s: wrong base. Reset it onto %s and rebuild.\n' \
			"$ticket" "$integration_only" "$integration" "$base" "$integration" >&2
		exit 3
	fi
	printf '%s is missing %s commit(s) from %s: needs a real merge (hand it to a merger).\n' \
		"$ticket" "$missing" "$integration" >&2
	exit 2
fi

before=$(git rev-parse --short "$integration")
integration_tree=$(worktree_for "$integration")
if [[ -n $integration_tree ]]; then
	git -C "$integration_tree" merge --ff-only --quiet "$ticket"
else
	git branch -f "$integration" "$ticket"
fi
printf 'Fast-forwarded %s: %s..%s\n' "$integration" "$before" "$(git rev-parse --short "$integration")"

if [[ $push -eq 1 ]]; then
	git push --quiet origin "$integration"
	printf 'Pushed %s to origin.\n' "$integration"
fi
