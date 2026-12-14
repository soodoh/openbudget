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

# run_from <dir> runs the script from <dir> and checks that prod.diff lists
# both the root file and the apps/web file.
run_from() {
	local dir=$1 out out_dir
	out=$(cd "$dir" && bash "$repo/scripts/review-diff.sh" main feature)
	out_dir=$(sed -n 's/^OUT_DIR=//p' <<< "$out")
	out_dirs+=("$out_dir")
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

printf 'review-diff test passed.\n'
