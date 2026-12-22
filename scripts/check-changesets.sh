#!/usr/bin/env bash
# Fails when a pending changeset would fail the Release workflow's `changeset status` step,
# for example a package outside the workspace or an invalid bump type. It reuses the changesets
# CLI, so it accepts exactly what release.yml accepts, and never edits the working tree.
#
# `changeset status` also compares the branch with main and fails when a package changed
# without a changeset, whatever the PR type. Presence is require-changeset.sh's job, so status
# runs in a throwaway copy of the changesets and package manifests with a single commit and no
# diff.
# Usage: check-changesets.sh [repo-root]
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
root=${1:-$here}
changeset="$here/node_modules/.bin/changeset"

fail() {
	printf 'changesets: %s\n' "$*" >&2
	exit 1
}

command -v jq >/dev/null || fail 'jq is required'
command -v git >/dev/null || fail 'git is required'
[[ -x $changeset ]] || fail "the changesets CLI is missing at $changeset; run bun install"
[[ -d $root/.changeset ]] || fail "no .changeset folder in $root"
jq -e . "$root/package.json" >/dev/null 2>&1 || fail "cannot read package.json at $root"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
copy="$tmp/copy"
mkdir -p "$copy"

# Copy the manifests, collecting the workspace package names as we go.
cp -R "$root/.changeset" "$copy/.changeset"
cp "$root/package.json" "$copy/package.json"
# Changesets finds a bun workspace by its lockfile, but never reads the contents.
: > "$copy/bun.lock"
names=()
shopt -s nullglob
while IFS= read -r pattern; do
	for dir in "$root"/$pattern; do
		[[ -f $dir/package.json ]] || continue
		rel=${dir#"$root"/}
		mkdir -p "$copy/$rel"
		cp "$dir/package.json" "$copy/$rel/package.json"
		names+=("$(jq -r '.name // empty' "$dir/package.json")")
	done
done < <(jq -r '(.workspaces | if type == "object" then .packages else . end)[]?' "$root/package.json")
shopt -u nullglob

git -C "$copy" init -q -b main
git -C "$copy" add -A
git -C "$copy" -c user.name=check -c user.email=check@example.com -c commit.gpgsign=false \
	-c core.hooksPath=/dev/null commit -q -m manifests

if (cd "$copy" && "$changeset" status --output="$tmp/status.json") >"$tmp/out" 2>&1; then
	printf 'Pending changesets are valid.\n'
	exit 0
fi

problems=()
valid=$(IFS=,; printf '%s' "${names[*]}" | sed 's/,/, /g')
while IFS= read -r line; do
	if [[ $line =~ Found\ changeset\ (.+)\ for\ package\ (.+)\ which\ is\ not\ in\ the\ workspace ]]; then
		problems+=(".changeset/${BASH_REMATCH[1]}.md: package ${BASH_REMATCH[2]} is not in the workspace (valid: ${valid:-none}; the web app's package is web, not @openbudget/web)")
	fi
done < "$tmp/out"

if ((${#problems[@]})); then
	printf 'changesets: %s\n' "${problems[@]}" >&2
else
	printf 'changesets: changeset status failed:\n' >&2
	grep -Ev '^ +at ' "$tmp/out" >&2 || true
fi
fail 'fix the pending changesets; the Release workflow would fail on them'
