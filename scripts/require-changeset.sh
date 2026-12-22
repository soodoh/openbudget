#!/usr/bin/env bash
# Fails when a feat, fix or perf pull request changes shipped web code without adding a
# changeset, which would leave the change out of the changelog and the version bump. An empty
# changeset opts out. check-changesets.sh validates what the changesets say.
# Usage: PR_TITLE=<title> require-changeset.sh <base> <head>
set -euo pipefail

fail() {
	printf 'changesets: %s\n' "$*" >&2
	exit 1
}

[[ $# -eq 2 && -n ${PR_TITLE:-} ]] || fail 'usage: PR_TITLE=<title> require-changeset.sh <base> <head>'

release_title='^(feat|fix|perf)(\([^)]*\))?!?:'
if [[ ! $PR_TITLE =~ $release_title ]]; then
	printf 'No changeset needed for this PR type.\n'
	exit 0
fi
type=${BASH_REMATCH[1]}

# changed <diff-option>... -- <pathspec>... lists what the branch changed since it forked.
changed() {
	git diff --name-only --no-ext-diff --no-renames "$@"
}
range="$1...$2"

# shellcheck disable=SC2310 # changed is a single command, and its failure is the condition.
shipped=$(changed "$range" -- apps/web/src apps/web/drizzle \
	':(exclude,glob)apps/web/**/__tests__/**' ':(exclude,glob)apps/web/**/*.test.*') ||
	fail 'could not determine which paths changed'
if [[ -z $shipped ]]; then
	printf 'No changeset needed: no shipped web code changed.\n'
	exit 0
fi

# shellcheck disable=SC2310 # As above.
added=$(changed --diff-filter=A "$range" -- ':(glob).changeset/*.md' ':(exclude).changeset/README.md') ||
	fail 'could not determine which changesets were added'
if [[ -n $added ]]; then
	printf 'Changeset found.\n'
	exit 0
fi

bump='patch'
[[ $type != feat ]] || bump=minor
# shellcheck disable=SC2016 # The backticks in the message are literal text.
{
	printf 'changesets: this %s PR changes shipped web code, so add a changeset:\n' "$type"
	printf '%s\n' "$shipped" | sed 's/^/  /'
	printf '\nRun `bun run changeset`, or commit a file such as .changeset/short-name.md:\n\n'
	printf -- '---\n"web": %s\n---\n\nDescribe the change for the changelog.\n\n' "$bump"
	printf 'If it should not be released, commit an empty one: `bun run changeset --empty`.\n'
} >&2
exit 1
