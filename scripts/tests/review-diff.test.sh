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

test_files=(
	scripts/tests/example.test.sh
	apps/web/scripts/container-smoke/container-contract.smoke.ts
	apps/web/src/web.test.ts
	apps/web/src/view.test.tsx
	apps/web/src/__tests__/helpers.ts
)
generated_files=(
	bun.lock
	apps/web/drizzle/meta/_journal.json
	apps/web/src/routeTree.gen.ts
)
for file in "${test_files[@]}" "${generated_files[@]}"; do
	mkdir -p "$(dirname "$file")"
	printf 'changed\n' > "$file"
done
git add .
git commit -qm 'change test and generated files'
cd "$tmp"

# in_diff <diff> <path> succeeds when the diff file has a hunk header for <path>.
in_diff() {
	grep -Fq "diff --git a/$2 b/$2" "$1"
}

# run_from <dir> [script] runs the script from <dir> and checks that prod.diff
# lists both the root file and the apps/web file, that tests.diff alone lists
# the test files, and that neither lists the generated files, with nothing on
# stderr.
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
		in_diff "$out_dir/prod.diff" "$file" || {
			printf 'prod.diff run from %s is missing %s\n' "$dir" "$file" >&2
			cat "$out_dir/prod.diff" >&2
			exit 1
		}
		grep -Fq "prod.diff:" <<< "$(grep -F " $file" "$out_dir/index.txt")" || {
			printf 'index.txt run from %s is missing %s\n' "$dir" "$file" >&2
			exit 1
		}
	done
	for file in "${test_files[@]}"; do
		in_diff "$out_dir/tests.diff" "$file" || {
			printf 'tests.diff run from %s is missing %s\n' "$dir" "$file" >&2
			exit 1
		}
		if in_diff "$out_dir/prod.diff" "$file"; then
			printf 'prod.diff run from %s should not list %s\n' "$dir" "$file" >&2
			exit 1
		fi
	done
	for file in "${generated_files[@]}"; do
		if in_diff "$out_dir/prod.diff" "$file" || in_diff "$out_dir/tests.diff" "$file"; then
			printf 'diffs run from %s should exclude %s\n' "$dir" "$file" >&2
			exit 1
		fi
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
