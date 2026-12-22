#!/usr/bin/env bash
set -euo pipefail

check="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-changesets.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# repo <root> builds a throwaway workspace with the packages web and docs.
repo() {
	local root=$1
	mkdir -p "$root/.changeset" "$root/apps/web" "$root/apps/docs"
	printf '# Changesets\n' > "$root/.changeset/README.md"
	cat > "$root/.changeset/config.json" <<'JSON'
{
	"changelog": "@changesets/cli/changelog",
	"commit": false,
	"access": "restricted",
	"baseBranch": "main",
	"updateInternalDependencies": "patch",
	"ignore": []
}
JSON
	printf '{"name":"root","private":true,"workspaces":["apps/*"]}\n' > "$root/package.json"
	printf '{"name":"web","version":"1.0.0","private":true}\n' > "$root/apps/web/package.json"
	printf '{"name":"docs","version":"1.0.0","private":true}\n' > "$root/apps/docs/package.json"
}

# changeset <root> <id> <package> <bump> writes .changeset/<id>.md.
changeset() {
	printf -- '---\n"%s": %s\n---\n\nA change.\n' "$3" "$4" > "$1/.changeset/$2.md"
}

expect_failure() {
	local root=$1
	shift
	if bash "$check" "$root" >"$tmp/stdout" 2>"$tmp/stderr"; then
		printf 'expected the check to fail in %s\n' "$root" >&2
		exit 1
	fi
	local diagnostic
	for diagnostic in "$@"; do
		grep -Fq -- "$diagnostic" "$tmp/stderr" || {
			printf 'missing diagnostic: %s\n' "$diagnostic" >&2
			cat "$tmp/stderr" >&2
			exit 1
		}
	done
}

empty="$tmp/empty"
repo "$empty"
bash "$check" "$empty" >/dev/null

valid="$tmp/valid"
repo "$valid"
changeset "$valid" good-web web patch
changeset "$valid" good-docs docs minor
changeset "$valid" good-none web none
bash "$check" "$valid" >/dev/null

# The check leaves the tree as it found it.
fingerprint() { (cd "$1" && find . -type f | LC_ALL=C sort | xargs cat | cksum; find . | LC_ALL=C sort | cksum); }
before=$(fingerprint "$valid")
bash "$check" "$valid" >/dev/null
[[ $before == "$(fingerprint "$valid")" ]] || {
	printf 'the check changed the working tree\n' >&2
	exit 1
}

# A package changed since main without a changeset is require-changeset.sh's job, not a failure here,
# even when the root is a git repository with a main branch.
changed="$tmp/changed"
repo "$changed"
git -C "$changed" init -q -b main
git -C "$changed" add -A
git -C "$changed" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false \
	-c core.hooksPath=/dev/null commit -q -m base
git -C "$changed" checkout -q -b feature
printf '{"name":"web","version":"1.0.0","private":true,"description":"changed"}\n' > "$changed/apps/web/package.json"
git -C "$changed" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false \
	-c core.hooksPath=/dev/null commit -qam change
bash "$check" "$changed" >/dev/null

wrong_name="$tmp/wrong-name"
repo "$wrong_name"
changeset "$wrong_name" good web patch
changeset "$wrong_name" bad-name '@openbudget/web' minor
expect_failure "$wrong_name" '.changeset/bad-name.md' '@openbudget/web' 'valid: docs, web' 'is web'
if grep -Fq '.changeset/good.md' "$tmp/stderr"; then
	printf 'the valid changeset was reported\n' >&2
	exit 1
fi

bad_bump="$tmp/bad-bump"
repo "$bad_bump"
changeset "$bad_bump" huge web huge
expect_failure "$bad_bump" 'Invalid change type'

printf 'Changeset check tests passed.\n'
