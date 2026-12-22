#!/usr/bin/env bash
set -euo pipefail

review_diff="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/review-diff.sh"
tmp=$(mktemp -d)
out_dirs=()
cleanup() {
	rm -rf "$tmp" "${out_dirs[@]}"
}
trap cleanup EXIT

repo="$tmp/repo"
git init -q -b main "$repo"
cd "$repo"
git config user.name 'Review Diff Test'
git config user.email 'review-diff@example.test'
git config core.hooksPath /dev/null
mkdir -p scripts apps/web/src
cp "$review_diff" scripts/review-diff.sh
printf 'root\n' > root.ts
printf 'web\n' > apps/web/src/web.ts
git add .
git commit -qm base

git switch -qc feature
printf 'root changed\n' > root.ts
git add root.ts
git commit -qm 'change root file'
printf 'web changed\n' > apps/web/src/web.ts
git add apps/web/src/web.ts
git commit -qm 'change web file'
cd "$tmp"

# run_from <dir> [script] runs the script from <dir> and checks that prod.diff
# lists both the root file and the apps/web file, with nothing on stderr.
run_from() {
	local dir=$1 script=${2:-$repo/scripts/review-diff.sh} out out_dir
	out=$(cd "$dir" && bash "$script" main feature 2> "$tmp/stderr") || {
		cat "$tmp/stderr" >&2
		exit 1
	}
	out_dir=$(sed -n 's/^OUT_DIR=//p' <<< "$out")
	out_dirs+=("$out_dir")
	if [[ -s "$tmp/stderr" ]]; then
		printf '%s run from %s wrote to stderr:\n' "$script" "$dir" >&2
		cat "$tmp/stderr" >&2
		exit 1
	fi
	for file in root.ts apps/web/src/web.ts; do
		grep -Fq "diff --git a/$file b/$file" "$out_dir/prod.diff" || {
			printf 'prod.diff run from %s is missing %s\n' "$dir" "$file" >&2
			cat "$out_dir/prod.diff" >&2
			exit 1
		}
		grep -Fq "prod.diff:" <<< "$(grep -F " $file" "$out_dir/index.txt")" || {
			printf 'index.txt run from %s is missing %s\n' "$dir" "$file" >&2
			exit 1
		}
	done
}

run_from "$repo"
run_from "$repo/apps/web"
run_from "$tmp"
run_from /tmp

# PR reviewers run a copy that sits outside any repo. It uses the caller's repo,
# and fails when the caller is not in one either.
copy="$tmp/outside/review-diff.sh"
mkdir "$tmp/outside"
cp "$review_diff" "$copy"
run_from "$repo" "$copy"
run_from "$repo/apps/web" "$copy"
if (cd "$tmp" && bash "$copy" main feature) > /dev/null 2>&1; then
	printf 'copy run outside any repo should have failed\n' >&2
	exit 1
fi

printf 'review-diff test passed.\n'
